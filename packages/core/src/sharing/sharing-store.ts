import type { DioramaAccess, Refusal } from "../auth/authorization.ts";
import type { GuestRole, SharedRole } from "../auth/roles.ts";
import type { Org } from "../orgs/org-store.ts";

export type AccessSubject = { kind: "person"; userId: string } | { kind: "everyone" };

export type AccessEntry = { subject: AccessSubject; role: SharedRole };

export type Person = {
  userId: string;
  name: string | undefined;
  email: string | undefined;
};

export type StoredAccessEntry = {
  role: SharedRole;
  subject: ({ kind: "person" } & Person) | { kind: "everyone" };
  /** `undefined` once the granter's account is deleted. */
  grantedBy: string | undefined;
  grantedAt: Temporal.Instant;
};

export type Guest = Person & {
  role: GuestRole;
  invitedEmail: string | undefined;
};

export type PendingInvitation = {
  id: string;
  email: string;
  role: GuestRole;
  sentAt: Temporal.Instant | undefined;
  expiresAt: Temporal.Instant;
};

export type DioramaSharing = {
  version: number;
  orgName: string;
  orgKind: Org["kind"];
  owner: Person;
  entries: StoredAccessEntry[];
  guests: Guest[];
  invitations: PendingInvitation[];
};

export type FoundPerson = Person & { emailVerified: boolean; memberSince: Temporal.Instant };

export type FindPeopleOutcome =
  | { outcome: "found"; matches: { email: string; people: FoundPerson[] }[] }
  | { outcome: "rate-limited" };

export type SharingToSave = {
  baseVersion: number;
  entries: readonly AccessEntry[];
  approvesProposalId?: string | undefined;
};

export type SaveSharingOutcome =
  | ({ outcome: "saved" } & DioramaSharing)
  | { outcome: "conflict"; current: DioramaSharing }
  | { outcome: "not-members"; userIds: string[] }
  | { outcome: "proposal-ended" }
  | Refusal;

export type ChangeGuestOutcome =
  | ({ outcome: "saved" } & DioramaSharing)
  | { outcome: "not-a-guest"; current: DioramaSharing }
  | Refusal;

export type RemoveOwnAccessOutcome = { outcome: "removed" } | { outcome: "no-entry" } | Refusal;

export type MoveDestination = { type: "own-library" } | { type: "space"; spaceId: string };

export type MoveOutcome = { outcome: "moved" } | { outcome: "space-not-usable" } | Refusal;

export type SharingStore = {
  getSharing: (access: DioramaAccess<"share">) => Promise<DioramaSharing>;
  /** Replaces the entries if `baseVersion` is still current. Entries that stay the same keep who granted them, and when. */
  saveSharing: (
    access: DioramaAccess<"share">,
    sharing: SharingToSave,
  ) => Promise<SaveSharingOutcome>;
  /** Ignores letter case. Several people can have the same email. */
  findOrgMembersByEmail: (
    access: DioramaAccess<"share">,
    emails: readonly string[],
    limit: { count: number; per: Temporal.Duration },
  ) => Promise<FindPeopleOutcome>;
  setGuestRole: (
    access: DioramaAccess<"share">,
    userId: string,
    role: GuestRole,
  ) => Promise<ChangeGuestOutcome>;
  removeGuest: (access: DioramaAccess<"share">, userId: string) => Promise<ChangeGuestOutcome>;
  removeOwnAccess: (access: DioramaAccess<"read">) => Promise<RemoveOwnAccessOutcome>;
  /** Ends all sharing, unless the diorama is already there. With `share` access, only its owner can move it. */
  moveDiorama: (
    access: DioramaAccess<"move" | "share">,
    to: MoveDestination,
  ) => Promise<MoveOutcome>;
};
