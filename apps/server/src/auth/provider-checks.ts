import type { MemberStore } from "@diorama-server/core/auth/member-store";
import type { ProviderAccount, UserIdentity } from "@diorama-server/core/auth/principal";
import {
  type ProviderCheck,
  type ProviderCheckResult,
  type ProviderCheckStore,
  standingFrom,
} from "@diorama-server/core/auth/provider-check-store";
import type { ServerSecrets } from "@diorama-server/core/crypto/keys";
import { z } from "zod";

import { logger } from "../logger.ts";
import type { Mode } from "../modes/mode.ts";
import { findIssuer, isIssuerConfigured } from "../oauth/providers.ts";
import { type UpstreamIdentityProvider, upstreamRequestTimeout } from "../oauth/upstream.ts";

import { createSealer } from "./sealer.ts";

const outageLimit = Temporal.Duration.from({ hours: 24 });
export const retryFailedAfter = Temporal.Duration.from({ minutes: 1 });
const lease = upstreamRequestTimeout.add({ seconds: 20 });

const sealingSubject = ({ issuer, subject }: ProviderAccount) => JSON.stringify([issuer, subject]);

export const createRefreshTokenSealer = (secrets: ServerSecrets) => {
  const sealer = createSealer(
    secrets,
    "upstream-refresh-token",
    z.object({ refreshToken: z.string() }),
  );
  return {
    seal: async (account: ProviderAccount, refreshToken: string) =>
      sealer.seal(sealingSubject(account), { refreshToken }),
    open: async (account: ProviderAccount, sealed: string) =>
      sealer.open(sealingSubject(account), sealed),
  };
};

const isAbout = (identity: UserIdentity, { issuer, subject }: ProviderAccount) =>
  identity.issuer === issuer && identity.subject === subject;

export const createProviderChecks = ({
  store,
  members,
  mode,
  serverSecrets,
}: {
  store: ProviderCheckStore;
  members: Pick<MemberStore, "endAccessFromEarlierSignIns">;
  mode: Mode;
  serverSecrets: ServerSecrets;
}) => {
  const refreshTokens = createRefreshTokenSealer(serverSecrets);

  const ask = async (
    provider: UpstreamIdentityProvider,
    check: ProviderCheck,
  ): Promise<ProviderCheckResult> => {
    const opened = await refreshTokens.open(check, check.sealedRefreshToken);
    if (opened.type === "unreadable") {
      logger.error("No SERVER_SECRET opens an account's refresh token, so it can't be checked");
      return { type: "failed" };
    }
    const refresh = await provider.refresh(opened.payload.refreshToken);
    switch (refresh.type) {
      case "refresh-token-refused":
      case "failed":
        return { type: refresh.type };
      case "not-identified":
        return {
          type: "inconclusive",
          sealedRefreshToken: await refreshTokens.seal(check, refresh.nextRefreshToken),
        };
      case "identified": {
        if (!isAbout(refresh.user.identity, check)) {
          logger.error("The provider answered a refresh with another account");
          return { type: "failed" };
        }
        const sealedRefreshToken = await refreshTokens.seal(check, refresh.nextRefreshToken);
        const decision = await mode.decideAdmission(refresh.user, "refresh");
        switch (decision.outcome) {
          case "admitted":
            return { type: "confirmed", member: decision.member, sealedRefreshToken };
          case "not-admitted":
            return { type: "not-admitted" };
          default:
            return decision satisfies never;
        }
      }
      default:
        return refresh satisfies never;
    }
  };

  const check = async (
    account: ProviderAccount,
    { confirmedWithin }: { confirmedWithin: Temporal.Duration },
  ) => {
    const issuer = await findIssuer(mode.providers, account);
    if (issuer.type === "not-configured") {
      logger.warn("Access ended for an account whose provider isn't configured", {
        issuer: account.issuer,
        subject: account.subject,
      });
      await members.endAccessFromEarlierSignIns(account);
      return "access-ended";
    }
    const timing = { confirmedWithin, retryFailedAfter, outageLimit };
    if (issuer.type === "found") {
      const claim = await store.claimCheck(account, timing, lease);
      if (claim.type === "claimed") {
        const result = await ask(issuer.provider, claim.check);
        await store.finishCheckUnlessSuperseded(claim.check, result);
      }
    }
    return standingFrom(await store.getFacts(account, timing));
  };

  return {
    check,
    isFromConfiguredProvider: async (account: ProviderAccount) =>
      isIssuerConfigured(mode.providers, account),
  };
};

export type ProviderChecks = ReturnType<typeof createProviderChecks>;
