import type { AdmittedMember } from "./member-store.ts";
import type { ProviderAccount } from "./principal.ts";

export type ProviderCheckTiming = {
  confirmedWithin: Temporal.Duration;
  retryFailedAfter: Temporal.Duration;
  outageLimit: Temporal.Duration;
};

export type ProviderStanding =
  | "confirmed"
  | "unverifiable"
  | "unavailable"
  | "unavailable-too-long"
  | "access-ended";

export type ProviderCheckFacts = {
  accessEnded: boolean;
  confirmedRecently: boolean;
  canConfirm: boolean;
  withinOutageLimit: boolean;
};

export const standingFrom = ({
  accessEnded,
  confirmedRecently,
  canConfirm,
  withinOutageLimit,
}: ProviderCheckFacts): ProviderStanding => {
  if (accessEnded) return "access-ended";
  if (confirmedRecently) return "confirmed";
  if (!canConfirm) return "unverifiable";
  return withinOutageLimit ? "unavailable" : "unavailable-too-long";
};

export type ProviderCheck = ProviderAccount & {
  sealedRefreshToken: string;
  lastSignedInAt: Temporal.Instant;
};

export type ProviderCheckResult =
  | { type: "confirmed"; member: AdmittedMember; sealedRefreshToken: string }
  | { type: "inconclusive"; sealedRefreshToken: string }
  | { type: "not-admitted" }
  | { type: "refresh-token-refused" }
  | { type: "failed" };

export type ProviderCheckStore = {
  claimCheck: (
    account: ProviderAccount,
    timing: ProviderCheckTiming,
    lease: Temporal.Duration,
  ) => Promise<{ type: "claimed"; check: ProviderCheck } | { type: "running-or-not-due" }>;
  finishCheckUnlessSuperseded: (check: ProviderCheck, result: ProviderCheckResult) => Promise<void>;
  getFacts: (account: ProviderAccount, timing: ProviderCheckTiming) => Promise<ProviderCheckFacts>;
};
