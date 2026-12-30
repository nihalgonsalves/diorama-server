import type { DioramaAccess, Refusal } from "../auth/authorization.ts";
import type { Principal, ProviderAccount } from "../auth/principal.ts";
import type { GuestRole } from "../auth/roles.ts";

export type NewInvitation = {
  tokenHash: string;
  email: string;
  role: GuestRole;
  lifetime: Temporal.Duration;
};

export type EmailCounter =
  | { kind: "sender"; account: ProviderAccount }
  | { kind: "recipient"; email: string };

export type OpenInvitation = {
  title: string | undefined;
  role: GuestRole;
  inviterEmail: string | undefined;
  isOwn: boolean;
};

export type AcceptOutcome =
  | { outcome: "accepted"; dioramaId: string; orgSlug: string }
  | { outcome: "own-invitation" }
  | { outcome: "not-usable" };

export type InvitationStore = {
  verifiedEmailOf: (userId: string) => Promise<string | undefined>;
  /** Those that already lead to one of the owner's dioramas, in lower case. */
  findKnownEmails: (ownerId: string, emails: readonly string[]) => Promise<string[]>;
  countEmail: (
    counter: EmailCounter,
    limit: { count: number; per: Temporal.Duration },
  ) => Promise<"counted" | "over-limit">;
  save: (
    access: DioramaAccess<"share">,
    invitation: NewInvitation,
    maxGuestsAndInvitations: number,
  ) => Promise<{ outcome: "saved" } | { outcome: "too-many-guests" } | Refusal>;
  markSent: (tokenHash: string) => Promise<void>;
  discard: (tokenHash: string) => Promise<void>;
  remove: (
    access: DioramaAccess<"share">,
    invitationId: string,
  ) => Promise<{ outcome: "removed" } | Refusal>;
  find: (tokenHash: string, reader: Principal) => Promise<OpenInvitation | undefined>;
  accept: (tokenHash: string, principal: Principal) => Promise<AcceptOutcome>;
  optOut: (email: string) => Promise<void>;
  isOptedOut: (email: string) => Promise<boolean>;
  deleteExpired: () => Promise<void>;
};
