import { deleteRequestedAccounts } from "@diorama-server/core/auth/delete-requested-accounts";
import type { FileStore } from "@diorama-server/core/content/file-store";
import { purgeAfterRetention } from "@diorama-server/core/dioramas/deleted-retention";
import { deleteAbandonedFiles } from "@diorama-server/core/dioramas/file-deletions";
import type { EmailSender } from "@diorama-server/core/email/email-sender";
import type { DeliveryScheduler } from "@diorama-server/core/events/delivery-scheduler";
import type { OrgStore } from "@diorama-server/core/orgs/org-store";
import { createServices } from "@diorama-server/core/services";
import type { Stores } from "@diorama-server/core/stores";
import { runJobAndLogFailure } from "@diorama-server/telemetry/spans";

import type { Config, ModeConfig } from "./config.ts";
import { createAccountDeletedSender } from "./email/account-deleted-email.ts";
import { createInvitationSender } from "./email/invitation-email.ts";
import { createHostedMode } from "./modes/hosted/hosted-mode.ts";
import type { Mode } from "./modes/mode.ts";
import { createSingleMode } from "./modes/single/single-mode.ts";
import { createIdentityProviders, type IdentityProviders } from "./oauth/providers.ts";
import { createSafeJsonFetcher, type OutboundTransport } from "./oauth/safe-fetch.ts";
import { createWebhookPorts, senderOver } from "./webhooks/ports.ts";

const admissionIn = async (config: ModeConfig, orgs: OrgStore) => {
  switch (config.kind) {
    case "single":
      return createSingleMode(config, orgs);
    case "hosted":
      return createHostedMode(orgs);
    default:
      return config satisfies never;
  }
};

export const createMode = async (
  config: ModeConfig,
  orgs: OrgStore,
  providers: IdentityProviders,
): Promise<Mode> => ({
  ...(await admissionIn(config, orgs)),
  providers,
  staticLogins: config.providers.flatMap((provider) =>
    provider.protocol === "static" ? provider.logins : [],
  ),
});

const throwAny = (message: string) => (errors: unknown[]) => {
  if (errors.length > 0) throw new AggregateError(errors, message);
};

export const createAppDependencies = async ({
  config,
  stores,
  files,
  deliveryScheduler,
  transport,
  sendEmail,
}: {
  config: Config & { mode: ModeConfig };
  stores: Stores;
  files: FileStore;
  deliveryScheduler: DeliveryScheduler;
  transport: OutboundTransport;
  sendEmail: EmailSender | undefined;
}) => {
  const services = createServices({
    ...stores,
    files,
    deliveryScheduler,
    webhooks: createWebhookPorts(config, () => senderOver(transport)),
    sendInvitation: sendEmail && createInvitationSender({ config, sendEmail }),
  });

  const deleteExpired = async () => {
    const deletions = await Promise.allSettled([
      stores.oauth.deleteExpired(),
      stores.sessions.deleteExpired(),
      stores.content.deleteExpired(),
      stores.drafts.deleteExpired(),
      stores.invitations.deleteExpired(),
      stores.feedback.deleteExpired(),
      stores.sharingProposals.deleteExpired(),
      stores.eventSubscriptions.deleteExpired(),
      purgeAfterRetention(stores.dioramas, config.deletedRetention).then(
        throwAny("Purging dioramas failed"),
      ),
      deleteRequestedAccounts(stores).then(throwAny("Deleting accounts failed")),
      deleteAbandonedFiles({ dioramas: stores.dioramas, files }).then(
        throwAny("Deleting files failed"),
      ),
    ]);
    const errors = deletions.flatMap((deletion): unknown[] =>
      deletion.status === "rejected" ? [deletion.reason] : [],
    );
    if (errors.length > 0) throw new AggregateError(errors, "Some deletions failed");
  };

  return {
    config,
    mode: await createMode(
      config.mode,
      stores.orgs,
      createIdentityProviders(config.publicUrl, config.mode.providers, config.serverSecrets),
    ),
    orgs: stores.orgs,
    store: stores.oauth,
    members: stores.members,
    providerCheckStore: stores.providerChecks,
    sessions: stores.sessions,
    changes: stores.changes,
    accountDeletions: stores.accountDeletions,
    sendAccountDeleted: sendEmail && createAccountDeletedSender({ config, sendEmail }),
    invitations: stores.invitations,
    ...services,
    fetchClientMetadata: createSafeJsonFetcher({
      transport,
      maxBytes: 5 * 1024,
      timeoutMs: 5_000,
      maxInFlight: 20,
      maxInFlightPerHost: 10,
      maxInFlightPerSentFor: 2,
    }),
    deleteExpired: async () => runJobAndLogFailure("delete expired entries", deleteExpired),
  };
};
