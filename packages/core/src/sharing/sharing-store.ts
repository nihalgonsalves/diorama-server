import type { DioramaAccess, Refusal } from "../auth/authorization.ts";
import type { SharedRole } from "../auth/roles.ts";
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

export type DioramaSharing = {
  version: number;
  orgName: string;
  orgKind: Org["kind"];
  owner: Person;
  entries: StoredAccessEntry[];
};

export type FoundPerson = Person & { emailVerified: boolean; memberSince: Temporal.Instant };

export type FindPeopleOutcome =
  | { outcome: "found"; matches: { email: string; people: FoundPerson[] }[] }
  | { outcome: "rate-limited" };

export type SaveSharingOutcome =
  | ({ outcome: "saved" } & DioramaSharing)
  | { outcome: "conflict"; current: DioramaSharing }
  | { outcome: "not-members"; userIds: string[] }
  | Refusal;

export type RemoveOwnEntryOutcome = { outcome: "removed" } | { outcome: "no-entry" } | Refusal;

export type SharingStore = {
  getSharing: (access: DioramaAccess<"share">) => Promise<DioramaSharing>;
  /** Replaces the entries if `baseVersion` is still current. Entries that stay the same keep who granted them, and when. */
  saveSharing: (
    access: DioramaAccess<"share">,
    sharing: { baseVersion: number; entries: readonly AccessEntry[] },
  ) => Promise<SaveSharingOutcome>;
  /** Ignores letter case. Several people can have the same email. */
  findOrgMembersByEmail: (
    access: DioramaAccess<"share">,
    emails: readonly string[],
    limit: { count: number; per: Temporal.Duration },
  ) => Promise<FindPeopleOutcome>;
  removeOwnEntry: (access: DioramaAccess<"read">) => Promise<RemoveOwnEntryOutcome>;
};
