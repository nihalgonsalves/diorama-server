import type { MemberStore } from "@diorama-server/core/auth/member-store";
import type { ProviderAccount } from "@diorama-server/core/auth/principal";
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
import type { IdTokenClaims } from "../oauth/id-token.ts";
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

const isAbout = (claims: IdTokenClaims, { issuer, subject }: ProviderAccount) =>
  claims.iss === issuer && claims.sub === subject;

export const createProviderChecks = ({
  store,
  members,
  upstream,
  mode,
  serverSecrets,
}: {
  store: ProviderCheckStore;
  members: Pick<MemberStore, "endAccessFromEarlierSignIns">;
  upstream: UpstreamIdentityProvider;
  mode: Mode;
  serverSecrets: ServerSecrets;
}) => {
  const refreshTokens = createRefreshTokenSealer(serverSecrets);

  const isFromConfiguredProvider = ({ issuer }: ProviderAccount) =>
    upstream.isConfiguredIssuer(issuer);

  const ask = async (check: ProviderCheck): Promise<ProviderCheckResult> => {
    const opened = await refreshTokens.open(check, check.sealedRefreshToken);
    if (opened.type === "unreadable") {
      logger.error("No SERVER_SECRET opens an account's refresh token, so it can't be checked");
      return { type: "failed" };
    }
    const refresh = await upstream.refresh(opened.payload.refreshToken);
    switch (refresh.type) {
      case "refresh-token-refused":
      case "failed":
        return { type: refresh.type };
      case "no-claims":
        return {
          type: "inconclusive",
          sealedRefreshToken: await refreshTokens.seal(check, refresh.nextRefreshToken),
        };
      case "claims": {
        if (!isAbout(refresh.claims, check)) {
          logger.error("The provider answered a refresh with another account");
          return { type: "failed" };
        }
        const sealedRefreshToken = await refreshTokens.seal(check, refresh.nextRefreshToken);
        const decision = await mode.decideAdmission(refresh.claims, "refresh");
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
    if (!isFromConfiguredProvider(account)) {
      logger.warn("Access ended for an account whose provider isn't configured", {
        issuer: account.issuer,
        subject: account.subject,
      });
      await members.endAccessFromEarlierSignIns(account);
      return "access-ended";
    }
    const timing = { confirmedWithin, retryFailedAfter, outageLimit };
    const claim = await store.claimCheck(account, timing, lease);
    if (claim.type === "claimed") {
      await store.finishCheckUnlessSuperseded(claim.check, await ask(claim.check));
    }
    return standingFrom(await store.getFacts(account, timing));
  };

  return { check, isFromConfiguredProvider };
};

export type ProviderChecks = ReturnType<typeof createProviderChecks>;
