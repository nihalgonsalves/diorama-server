import { setTimeout } from "node:timers/promises";

import type { AccountDeletionStore } from "@diorama-server/core/auth/account-deletion-store";
import { isSameAccount, type OrgMember } from "@diorama-server/core/auth/principal";
import type { Context } from "hono";

import type { Mode } from "../modes/mode.ts";
import { findIssuer } from "../oauth/providers.ts";
import { accountDeletedPath, accountPath, confirmedAnotherAccountPath } from "../shared/shell.ts";

import type { SignInContinuation } from "./pending-login.ts";
import type { BrowserSessions } from "./session.ts";
import type { UpstreamConfirmationResult, UpstreamLogin } from "./upstream-login.ts";

const longestEmailWait = Temporal.Duration.from({ seconds: 5 }).total("milliseconds");

export type SendAccountDeleted = (to: string) => Promise<void>;

export const createAccountDeletion = ({
  store,
  sendAccountDeleted,
  browserSessions,
  upstreamLogin,
  mode,
}: {
  store: AccountDeletionStore;
  sendAccountDeleted: SendAccountDeleted | undefined;
  browserSessions: BrowserSessions;
  upstreamLogin: UpstreamLogin;
  mode: Pick<Mode, "providers" | "accountDeletion">;
}) => {
  const confirmAtProvider = async (
    c: Context,
    { principal, sessionIdHash }: { principal: OrgMember; sessionIdHash: string },
  ): Promise<
    { type: "redirect"; url: string } | { type: "not-offered" } | { type: "provider-unavailable" }
  > => {
    if (mode.accountDeletion === "not-offered") return { type: "not-offered" };
    const issuer = await findIssuer(mode.providers, principal);
    if (issuer.type !== "found") return { type: "provider-unavailable" };
    const beginning = await upstreamLogin.begin(
      c,
      { kind: "confirm-account-deletion", sessionIdHash },
      { providerId: issuer.provider.id, account: "ask-which" },
    );
    return beginning.type === "redirect" ? beginning : { type: "provider-unavailable" };
  };

  const finishConfirmation = async (
    c: Context,
    { sessionIdHash }: Extract<SignInContinuation, { kind: "confirm-account-deletion" }>,
    result: UpstreamConfirmationResult,
  ) => {
    switch (result.outcome) {
      case "refused":
        return c.redirect(accountPath, 303);
      case "failed":
        return c.text("Confirming your account failed. Try again from your account page.", 502);
      case "identified": {
        const session = await browserSessions.liveSession(c);
        if (session?.idHash !== sessionIdHash) {
          return c.text("You signed out or signed in again since you started. Start again.", 400);
        }
        if (!isSameAccount(result.user.identity, session.principal)) {
          return c.redirect(confirmedAnotherAccountPath, 303);
        }
        const deletion = await store.request(session.principal.id);
        if (deletion.outcome === "requested" && deletion.verifiedEmail !== null) {
          await Promise.race([
            sendAccountDeleted?.(deletion.verifiedEmail),
            setTimeout(longestEmailWait),
          ]);
        }
        return c.redirect(accountDeletedPath, 303);
      }
      default:
        return result satisfies never;
    }
  };

  return { confirmAtProvider, finishConfirmation };
};

export type AccountDeletion = ReturnType<typeof createAccountDeletion>;
