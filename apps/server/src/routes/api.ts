import type { OAuthStore } from "@diorama-server/core/auth/oauth-store";
import type { OrgMember } from "@diorama-server/core/auth/principal";
import type { SessionStore } from "@diorama-server/core/auth/session-store";
import type { ChangeFeed, Subscription } from "@diorama-server/core/changes/change-feed";
import { latest } from "@diorama-server/core/changes/latest";
import { accessRecheckInterval, watchChanges } from "@diorama-server/core/changes/watch";
import type { DioramaComments } from "@diorama-server/core/comments/comment-service";
import { createConcurrencyLimiter } from "@diorama-server/core/concurrency";
import type { ContentAccess } from "@diorama-server/core/content/content-access";
import {
  bootstrapUrl,
  createContentHosts,
  installManifestUrl,
} from "@diorama-server/core/content/content-hosts";
import type { PrivateArea } from "@diorama-server/core/data/private-areas";
import { viewerPath } from "@diorama-server/core/orgs/org-paths";
import type { OrgStore } from "@diorama-server/core/orgs/org-store";
import type { Services } from "@diorama-server/core/services";
import { emailsIn } from "@diorama-server/core/sharing/proposal-store";
import type {
  AccessEntry,
  ChangeGuestOutcome,
  DioramaSharing,
  Person,
} from "@diorama-server/core/sharing/sharing-store";
import { typeId } from "@diorama-server/core/type-ids";
import { annotateSpan } from "@diorama-server/telemetry/spans";
import { OpenAPIHandler } from "@orpc/openapi/fetch";
import { implement, onError, ORPCError } from "@orpc/server";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";

import type { AccountDeletion } from "../auth/account-deletion.ts";
import type { SessionEnv, SignedInSession } from "../auth/session.ts";
import type { Config } from "../config.ts";
import { dioramaAttributes } from "../diorama-attributes.ts";
import { logger } from "../logger.ts";
import {
  commentListFor,
  memberSummary,
  summariseWith,
  type ViewedVersions,
  versionHistoryFor,
  versionListFor,
} from "../mcp/summaries.ts";
import type { ClientNames } from "../oauth/client-names.ts";
import { apiContract, apiPrefix } from "../shared/api.ts";
import { refusalError, type ViewRouter } from "../view-router.ts";

import type { ConnectedAppsData, SignedInBrowsersData } from "./account-page.ts";
import { audienceFrom, type SpacesData } from "./admin-page.ts";
import type { DeletedData } from "./deleted-page.ts";
import type { IndexData, SpaceLibraryData } from "./index-page.ts";

const historyPageSize = 20;

const maxBodyBytes = 512 * 1024;

const maxOpenStreamsPerPerson = 50;

const sessionRecheck = Temporal.Duration.from({ minutes: 1 });

const personSummary = ({ userId, name, email }: Person) => ({
  user_id: typeId("usr", userId),
  ...(name === undefined ? {} : { name }),
  ...(email === undefined ? {} : { email }),
});

const privateAreaSummary = ({ documents, bytes, ...person }: PrivateArea) => ({
  ...personSummary(person),
  documents,
  bytes,
});

const sharingSummary = (sharing: DioramaSharing) => ({
  version: sharing.version,
  org_name: sharing.orgName,
  org_kind: sharing.orgKind,
  owner: personSummary(sharing.owner),
  entries: sharing.entries.map(({ subject, role }) => ({
    subject:
      subject.kind === "person"
        ? { kind: subject.kind, ...personSummary(subject) }
        : { kind: subject.kind },
    role,
  })),
  guests: sharing.guests.map(({ role, invitedEmail, ...person }) => ({
    ...personSummary(person),
    role,
    ...(invitedEmail !== undefined && { invited_email: invitedEmail }),
  })),
  invitations: sharing.invitations.map(({ id, email, role, sentAt, expiresAt }) => ({
    id: typeId("inv", id),
    email,
    role,
    was_sent: sentAt !== undefined,
    expires_at: expiresAt.toString(),
  })),
});

const unsentIn = ({ deliveries }: { deliveries: { email: string; outcome: string }[] }) =>
  deliveries.flatMap(({ email, outcome }) => (outcome === "sent" ? [] : email));

const changedGuests = (
  errors: Parameters<typeof refusalError>[0] & {
    CONFLICT: (options: { data: ReturnType<typeof sharingSummary> }) => Error;
  },
  changed: ChangeGuestOutcome,
) => {
  if (changed.outcome === "saved") return sharingSummary(changed);
  if (changed.outcome === "not-a-guest") {
    throw errors.CONFLICT({ data: sharingSummary(changed.current) });
  }
  throw refusalError(errors, changed);
};

type RefreshListener = { refresh: () => Promise<void>; onError: (error: unknown) => void };

const createApiRouter = ({
  config,
  clientNames,
  contentAccess,
  getSession,
  dioramasFor,
  commentsFor,
  sharingFor,
  invitationsFor,
  dataFor,
  libraryData,
  spaceLibraryData,
  deletedData,
  connectedAppsData,
  signedInBrowsersData,
  spacesData,
  spacesFor,
  orgs,
  changes,
  oauthStore,
  sessionStore,
  viewRouter,
}: {
  config: Config;
  clientNames: ClientNames;
  contentAccess: ContentAccess;
  getSession: SessionStore["getSession"];
  dioramasFor: Services["dioramasFor"];
  commentsFor: Services["commentsFor"];
  sharingFor: Services["sharingFor"];
  invitationsFor: Services["invitationsFor"];
  dataFor: Services["dataFor"];
  libraryData: IndexData;
  spaceLibraryData: SpaceLibraryData;
  deletedData: DeletedData;
  connectedAppsData: ConnectedAppsData;
  signedInBrowsersData: SignedInBrowsersData;
  spacesData: SpacesData;
  spacesFor: Services["spacesFor"];
  orgs: Pick<OrgStore, "getOrg">;
  changes: ChangeFeed;
  oauthStore: OAuthStore;
  sessionStore: SessionStore;
  viewRouter: ViewRouter;
}) => {
  const hosts = createContentHosts(config);
  const openStreams = createConcurrencyLimiter(maxOpenStreamsPerPerson);

  const api = implement(apiContract).$context<
    SignedInSession & {
      confirmAccountDeletion: () => ReturnType<AccountDeletion["confirmAtProvider"]>;
    }
  >();

  /**
   * What `watch` sends, failing as not found once it sends nothing, and as unauthorized once the
   * viewer's session ends.
   */
  const whileSignedIn = async function* whileSignedIn<T>(
    {
      context,
      signal,
      errors,
    }: {
      context: { principal: OrgMember; sessionIdHash: string };
      signal?: AbortSignal | undefined;
      errors: Record<"NOT_FOUND" | "UNAUTHORIZED" | "TOO_MANY_REQUESTS", () => Error>;
    },
    watch: (
      onValue: (value: T | undefined) => void,
      onError: (error: unknown) => void,
    ) => Subscription,
  ): AsyncGenerator<T> {
    await using slot = await openStreams.acquire(context.principal.id);
    if (slot.outcome === "at-capacity") throw errors.TOO_MANY_REQUESTS();
    yield* latest<T>(({ send, fail }) => {
      const checkSession = async () => {
        if (!(await getSession(context.sessionIdHash))) fail(errors.UNAUTHORIZED());
      };
      const sessionCheck = setInterval(() => {
        checkSession().catch(fail);
      }, sessionRecheck.total("milliseconds"));
      const stopping = new AsyncDisposableStack();
      stopping.use(
        watch((value) => {
          if (value === undefined) fail(errors.NOT_FOUND());
          else send(value);
        }, fail),
      );
      stopping.defer(() => {
        clearInterval(sessionCheck);
      });
      return stopping;
    }, signal);
  };

  /** Leaves out repeats: one would tell the viewer that something they may not see had changed. */
  const changesOf = async function* changesOf<T>(
    options: Parameters<typeof whileSignedIn>[0],
    { read, watch }: { read: () => Promise<T>; watch: (listener: RefreshListener) => Subscription },
  ): AsyncGenerator<T> {
    let lastSent: string | undefined;
    const values = whileSignedIn<T>(options, (onValue, onFailure) =>
      watch({
        refresh: async () => {
          onValue(await read());
        },
        onError: onFailure,
      }),
    );
    for await (const value of values) {
      const encoded = JSON.stringify(value);
      if (encoded === lastSent) continue;
      lastSent = encoded;
      yield value;
    }
  };

  const watchAccount = ({ id }: OrgMember, listener: RefreshListener) =>
    watchChanges({
      changes,
      source: { subjectId: id, topic: "account" },
      recheckEvery: accessRecheckInterval,
      ...listener,
    });

  return api.router({
    ...viewRouter,
    dioramas: {
      ...viewRouter.dioramas,
      purge: api.dioramas.purge.handler(async ({ context, input, errors }) => {
        const purged = await dioramasFor(context.principal).purge(input.diorama_id);
        if (purged.outcome !== "purged") throw refusalError(errors, purged);
        for (const error of purged.fileErrors) {
          logger.error("Deleting a purged diorama's files failed: they stay queued", { error });
        }
      }),
      history: api.dioramas.history.handler(async ({ context, input, errors }) => {
        const listed = await dioramasFor(context.principal).versionHistory(input.diorama_id, {
          before: input.before,
          limit: historyPageSize,
        });
        if (listed.outcome !== "listed") throw refusalError(errors, listed);
        return versionHistoryFor(context.principal, listed);
      }),
      restoreVersion: api.dioramas.restoreVersion.handler(async ({ context, input, errors }) => {
        const restored = await dioramasFor(context.principal).restoreVersion({
          dioramaId: input.diorama_id,
          versionId: input.version_id,
          baseVersionId: input.base_version_id,
        });
        if (restored.outcome === "conflict") throw errors.CONFLICT();
        if (restored.outcome === "invalid") throw errors.BAD_REQUEST({ message: restored.message });
        if (restored.outcome !== "published") throw refusalError(errors, restored);
        return { diorama: summariseWith(config, context.principal)(restored.diorama) };
      }),
      beginInstalling: api.dioramas.beginInstalling.handler(async ({ context, input, errors }) => {
        const begun = await contentAccess.beginInstalling(context.principal, {
          dioramaId: input.diorama_id,
          heldBy: { kind: "session", sessionIdHash: context.sessionIdHash },
        });
        if (!begun) throw errors.NOT_FOUND();
        const origin = hosts.dioramaOrigin(begun.version.dioramaId);
        return { manifest_url: installManifestUrl(origin, begun.token) };
      }),
      watchVersions: api.dioramas.watchVersions.handler(async function* (options) {
        const { context, input } = options;
        const listings = whileSignedIn<ViewedVersions>(options, (onVersions, failed) =>
          dioramasFor(context.principal).watchVersions(input.diorama_id, {
            onVersions,
            onError: failed,
          }),
        );
        for await (const viewed of listings) yield versionListFor(context.principal, viewed);
      }),
    },
    comments: {
      ...viewRouter.comments,
      watch: api.comments.watch.handler(async function* (options) {
        const { context, input } = options;
        const listings = whileSignedIn<DioramaComments>(options, (onComments, failed) =>
          commentsFor({ principal: context.principal }).watch(input.diorama_id, {
            onComments,
            onError: failed,
          }),
        );
        for await (const listed of listings) yield commentListFor(context.principal, listed);
      }),
    },
    privateAreas: {
      list: api.privateAreas.list.handler(async ({ context, input, errors }) => {
        const listed = await dataFor(context.principal).listPrivateAreas(input.diorama_id);
        if (listed.outcome !== "listed") throw refusalError(errors, listed);
        return {
          areas: listed.areas.map(privateAreaSummary),
        };
      }),
      clear: api.privateAreas.clear.handler(async ({ context, input, errors }) => {
        const cleared = await dataFor(context.principal).clearPrivateArea(
          input.diorama_id,
          input.user_id,
        );
        if (cleared.outcome !== "cleared") throw refusalError(errors, cleared);
      }),
    },
    sharing: {
      get: api.sharing.get.handler(async ({ context, input, errors }) => {
        const read = await sharingFor(context.principal).get(input.diorama_id);
        if (read.outcome !== "read") throw refusalError(errors, read);
        return sharingSummary(read);
      }),
      save: api.sharing.save.handler(async ({ context, input, errors }) => {
        const saved = await sharingFor(context.principal).save(input.diorama_id, {
          baseVersion: input.base_version,
          entries: input.entries.map(({ subject, role }): AccessEntry => ({
            subject:
              subject.kind === "person" ? { kind: subject.kind, userId: subject.user_id } : subject,
            role,
          })),
          approvesProposalId: input.proposal_id,
        });
        if (saved.outcome === "saved") return sharingSummary(saved);
        if (saved.outcome === "conflict") {
          throw errors.CONFLICT({ data: sharingSummary(saved.current) });
        }
        if (saved.outcome === "proposal-ended") throw errors.PROPOSAL_ENDED();
        if (saved.outcome === "invalid") throw errors.BAD_REQUEST({ message: saved.message });
        if (saved.outcome === "not-members") {
          throw errors.NOT_MEMBERS({
            data: { user_ids: saved.userIds.map((id) => typeId("usr", id)) },
          });
        }
        throw refusalError(errors, saved);
      }),
      setGuestRole: api.sharing.setGuestRole.handler(async ({ context, input, errors }) =>
        changedGuests(
          errors,
          await sharingFor(context.principal).setGuestRole(
            input.diorama_id,
            input.user_id,
            input.role,
          ),
        ),
      ),
      removeGuest: api.sharing.removeGuest.handler(async ({ context, input, errors }) =>
        changedGuests(
          errors,
          await sharingFor(context.principal).removeGuest(input.diorama_id, input.user_id),
        ),
      ),
      leave: api.sharing.leave.handler(async ({ context, input, errors }) => {
        const left = await sharingFor(context.principal).leave(input.diorama_id);
        if (left.outcome !== "removed" && left.outcome !== "no-entry") {
          throw refusalError(errors, left);
        }
      }),
      getProposal: api.sharing.getProposal.handler(async ({ context, input, errors }) => {
        const read = await sharingFor(context.principal).getProposal(
          input.diorama_id,
          input.proposal_id,
        );
        if (read.outcome === "proposal-ended") throw errors.PROPOSAL_ENDED();
        if (read.outcome !== "read") throw refusalError(errors, read);
        const { clientId, additions, status } = read.proposal;
        const [client, new_emails] = await Promise.all([
          clientNames(clientId),
          invitationsFor?.(context.principal).withoutKnown(emailsIn(additions)),
        ]);
        return { client, additions, status, new_emails };
      }),
      denyProposal: api.sharing.denyProposal.handler(async ({ context, input, errors }) => {
        const denied = await sharingFor(context.principal).denyProposal(
          input.diorama_id,
          input.proposal_id,
        );
        if (denied.outcome === "proposal-ended") throw errors.PROPOSAL_ENDED();
        if (denied.outcome !== "decided") throw refusalError(errors, denied);
      }),
      findPeople: api.sharing.findPeople.handler(async ({ context, input, errors }) => {
        const found = await sharingFor(context.principal).findPeople(
          input.diorama_id,
          input.emails,
        );
        if (found.outcome === "rate-limited") throw errors.TOO_MANY_REQUESTS();
        if (found.outcome !== "found") throw refusalError(errors, found);
        return {
          matches: found.matches.map(({ email, people }) => ({
            email,
            people: people.map((person) =>
              Object.assign(personSummary(person), {
                email_verified: person.emailVerified,
                member_since: person.memberSince.toString(),
              }),
            ),
          })),
        };
      }),
    },
    invitations: {
      send: api.invitations.send.handler(async ({ context, input, errors }) => {
        if (!invitationsFor) throw errors.NOT_FOUND();
        const { diorama_id, ...invitation } = input;
        const invited = await invitationsFor(context.principal).invite(diorama_id, invitation);
        if (invited.outcome !== "invited") throw refusalError(errors, invited);
        return { unsent: unsentIn(invited) };
      }),
      approveProposal: api.invitations.approveProposal.handler(
        async ({ context, input, errors }) => {
          if (!invitationsFor) throw errors.NOT_FOUND();
          const { diorama_id, proposal_id, ...invitation } = input;
          const invited = await invitationsFor(context.principal).approveProposal(
            diorama_id,
            proposal_id,
            invitation,
          );
          if (invited.outcome === "proposal-ended") throw errors.PROPOSAL_ENDED();
          if (invited.outcome !== "invited") throw refusalError(errors, invited);
          return { unsent: unsentIn(invited) };
        },
      ),
      remove: api.invitations.remove.handler(async ({ context, input, errors }) => {
        if (!invitationsFor) throw errors.NOT_FOUND();
        const removed = await invitationsFor(context.principal).remove(
          input.diorama_id,
          input.invitation_id,
        );
        if (removed.outcome !== "removed") throw refusalError(errors, removed);
      }),
      accept: api.invitations.accept.handler(async ({ context, input, errors }) => {
        if (!invitationsFor) throw errors.NOT_FOUND();
        const accepted = await invitationsFor(context.principal).accept(input.token);
        if (accepted.outcome !== "accepted") return { outcome: accepted.outcome };
        const { dioramaId, orgSlug } = accepted;
        return { outcome: "accepted", path: viewerPath(orgSlug, typeId("dio", dioramaId)) };
      }),
    },
    library: {
      watch: api.library.watch.handler(async function* (options) {
        const { context, input, errors } = options;
        yield* changesOf(options, {
          read: async () => {
            const listed = await libraryData(context.principal, input);
            if (listed.outcome !== "listed") throw errors.BAD_REQUEST();
            return listed.library;
          },
          watch: dioramasFor(context.principal).watchLibrary,
        });
      }),
      watchSpace: api.library.watchSpace.handler(async function* (options) {
        const { context, input, errors } = options;
        const { principal } = context;
        const { space_id: spaceId, ...query } = input;
        yield* changesOf(options, {
          read: async () => {
            const listed = await spaceLibraryData(principal, spaceId, query);
            if (listed.outcome !== "listed") throw errors.NOT_FOUND();
            return listed.library;
          },
          watch: dioramasFor(principal).watchLibrary,
        });
      }),
      watchDeleted: api.library.watchDeleted.handler(async function* (options) {
        const { context, input, errors } = options;
        yield* changesOf(options, {
          read: async () => {
            const listed = await deletedData(context.principal, input);
            if (listed.outcome !== "listed") throw errors.BAD_REQUEST();
            return listed.deleted;
          },
          watch: dioramasFor(context.principal).watchLibrary,
        });
      }),
    },
    connectedApps: {
      watch: api.connectedApps.watch.handler(async function* (options) {
        const { principal } = options.context;
        yield* changesOf(options, {
          read: async () => connectedAppsData(principal),
          watch: (listener) => watchAccount(principal, listener),
        });
      }),
      disconnect: api.connectedApps.disconnect.handler(async ({ context, input }) =>
        oauthStore.disconnectClients(context.principal.id, { clientId: input.client_id }),
      ),
      disconnectAll: api.connectedApps.disconnectAll.handler(async ({ context }) =>
        oauthStore.disconnectClients(context.principal.id, "all"),
      ),
    },
    signedInBrowsers: {
      watch: api.signedInBrowsers.watch.handler(async function* (options) {
        const { principal, sessionIdHash } = options.context;
        yield* changesOf(options, {
          read: async () => signedInBrowsersData(principal, sessionIdHash),
          watch: (listener) => watchAccount(principal, listener),
        });
      }),
      signOut: api.signedInBrowsers.signOut.handler(async ({ context, input }) =>
        sessionStore.endSessions(context.principal.id, { publicId: input.id }),
      ),
      signOutOthers: api.signedInBrowsers.signOutOthers.handler(async ({ context }) =>
        sessionStore.endSessions(context.principal.id, { allExceptIdHash: context.sessionIdHash }),
      ),
    },
    spaces: {
      list: api.spaces.list.handler(async ({ context, input, errors }) => {
        const listed = await spacesData(context, input.org_id, "all");
        if (listed.outcome === "not-found") throw errors.NOT_FOUND();
        return listed.list;
      }),
      create: api.spaces.create.handler(async ({ context, input, errors }) => {
        const { org_id: orgId, space_id: spaceId, name, audience } = input;
        const settings = { name, audience: audienceFrom(audience) };
        const created = await spacesFor(context, orgId).create(spaceId, settings);
        if (created.outcome === "rate-limited") throw errors.TOO_MANY_REQUESTS();
        if (created.outcome === "not-found") throw errors.NOT_FOUND();
      }),
      change: api.spaces.change.handler(async ({ context, input, errors }) => {
        const { org_id: orgId, space_id: spaceId, name, audience } = input;
        const changed = await spacesFor(context, orgId).change({
          spaceId,
          name,
          audience: audience && audienceFrom(audience),
        });
        if (changed.outcome === "not-found") throw errors.NOT_FOUND();
      }),
    },
    moving: {
      destinations: api.moving.destinations.handler(async ({ context, input, errors }) => {
        const { principal } = context;
        const read = await sharingFor(principal).ownerToMoveFrom(input.diorama_id);
        if (read.outcome !== "read") throw refusalError(errors, read);
        const [listed, org] = await Promise.all([
          spacesData(context, principal.orgId, "usable"),
          orgs.getOrg(principal.orgId),
        ]);
        if (listed.outcome === "not-found") throw errors.NOT_FOUND();
        return {
          ...listed.list,
          org_name: org.name,
          current_space_id:
            read.owner.type === "space" ? typeId("spc", read.owner.spaceId) : undefined,
        };
      }),
      move: api.moving.move.handler(async ({ context, input, errors }) => {
        const { diorama_id: dioramaId, to } = input;
        const moved = await sharingFor(context.principal).move(
          dioramaId,
          to.type === "space" ? { type: to.type, spaceId: to.space_id } : to,
        );
        if (moved.outcome === "space-not-usable") throw errors.SPACE_NOT_USABLE();
        if (moved.outcome !== "moved") throw refusalError(errors, moved);
      }),
    },
    accountDeletion: {
      confirmAtProvider: api.accountDeletion.confirmAtProvider.handler(
        async ({ context, errors }) => {
          const beginning = await context.confirmAccountDeletion();
          switch (beginning.type) {
            case "redirect":
              return { url: beginning.url };
            case "not-offered":
              throw errors.NOT_FOUND();
            case "provider-unavailable":
              throw errors.SERVICE_UNAVAILABLE();
            default:
              return beginning satisfies never;
          }
        },
      ),
    },
    session: {
      me: api.session.me.handler(({ context }) => memberSummary(context.principal)),
    },
    shell: {
      bootstrap: api.shell.bootstrap.handler(async ({ context, input, errors }) => {
        const begun = await contentAccess.beginViewing(context.principal, {
          dioramaId: input.diorama_id,
          versionId: input.version_id,
          heldBy: { kind: "session", sessionIdHash: context.sessionIdHash },
          frameAncestors: [config.publicUrl.origin],
          bindingHash: input.binding_hash,
        });
        if (!begun) throw errors.NOT_FOUND();

        const url = bootstrapUrl(hosts.versionOrigin(begun.version), begun.token, input.path);
        return { url, title: begun.title };
      }),
    },
  });
};

export const apiErrorResponse = (
  code: "UNAUTHORIZED" | "NOT_FOUND" | "PAYLOAD_TOO_LARGE",
): Response => {
  const error = new ORPCError(code);
  return Response.json(error.toJSON(), { status: error.status });
};

export const apiBodyLimit = bodyLimit({
  maxSize: maxBodyBytes,
  onError: () => apiErrorResponse("PAYLOAD_TOO_LARGE"),
});

export const createApiHandler = ({
  accountDeletion,
  ...dependencies
}: Parameters<typeof createApiRouter>[0] & { accountDeletion: AccountDeletion }) => {
  const handler = new OpenAPIHandler(createApiRouter(dependencies), {
    clientInterceptors: [
      async (call) => {
        annotateSpan({ "rpc.method": call.path.join("."), ...dioramaAttributes(call.input) });
        return call.next();
      },
    ],
    interceptors: [
      onError((error) => {
        if (!(error instanceof ORPCError) || error.status >= 500) {
          logger.error("API request failed", { error });
        }
      }),
    ],
  });

  return async (c: Context<SessionEnv>): Promise<Response> => {
    const { principal, orgRole, sessionIdHash } = c.var;
    const context = {
      principal,
      orgRole,
      sessionIdHash,
      confirmAccountDeletion: async () =>
        accountDeletion.confirmAtProvider(c, { principal, sessionIdHash }),
    };
    const { matched, response } = await handler.handle(c.req.raw, { prefix: apiPrefix, context });
    // Through the context, for the cookies that procedures set.
    return matched ? c.newResponse(response.body, response) : apiErrorResponse("NOT_FOUND");
  };
};
