import type { OrgRole, SignedInMember, SignIn } from "./principal.ts";

export type BrowserSession = SignedInMember & {
  orgRole: OrgRole;
  expiresAt: Temporal.Instant;
  providerConfirmedAt: Temporal.Instant;
  canAskProvider: boolean;
};

export type OrgSession = Pick<BrowserSession, "principal" | "orgRole">;

export type ListedSession = {
  publicId: string;
  browser: string | undefined;
  isCurrent: boolean;
  signedInAt: Temporal.Instant;
};

export type SessionStore = {
  createSession: (
    idHash: string,
    signIn: SignIn,
    lifetime: Temporal.Duration,
    browser?: string,
  ) => Promise<"created" | "access-ended-since-sign-in">;
  getSession: (idHash: string) => Promise<BrowserSession | undefined>;
  extendSession: (idHash: string, lifetime: Temporal.Duration) => Promise<void>;
  deleteSession: (idHash: string) => Promise<void>;
  /** The current one first. */
  listSessions: (userId: string, currentIdHash: string) => Promise<ListedSession[]>;
  endSessions: (
    userId: string,
    which: { publicId: string } | { allExceptIdHash: string },
  ) => Promise<void>;
  deleteExpired: () => Promise<void>;
};
