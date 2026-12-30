import type { AccessEntry, AccessSubject } from "./sharing-store.ts";

export const maxSharingEntries = 500;

type SharingState = {
  version: number;
  entries: readonly AccessEntry[];
  memberIds: ReadonlySet<string>;
};

type SharingDecision =
  | { outcome: "apply"; changed: AccessEntry[]; removed: AccessSubject[] }
  | { outcome: "unchanged" }
  | { outcome: "conflict" }
  | { outcome: "not-members"; userIds: string[] };

export const subjectKey = (subject: AccessSubject) =>
  subject.kind === "person" ? subject.userId : subject.kind;

export const peopleIn = (entries: readonly AccessEntry[]) =>
  entries.flatMap(({ subject }) => (subject.kind === "person" ? [subject.userId] : []));

export const decideSharing = (
  { baseVersion, entries: wanted }: { baseVersion: number; entries: readonly AccessEntry[] },
  { version, entries: current, memberIds }: SharingState,
): SharingDecision => {
  if (version !== baseVersion) return { outcome: "conflict" };

  const currentRoles = new Map(current.map(({ subject, role }) => [subjectKey(subject), role]));
  const wantedKeys = new Set(wanted.map(({ subject }) => subjectKey(subject)));
  const changed = wanted.filter(
    ({ subject, role }) => currentRoles.get(subjectKey(subject)) !== role,
  );
  const removed = current
    .map(({ subject }) => subject)
    .filter((subject) => !wantedKeys.has(subjectKey(subject)));
  if (changed.length === 0 && removed.length === 0) return { outcome: "unchanged" };

  const strangers = peopleIn(wanted).filter((userId) => !memberIds.has(userId));
  if (strangers.length > 0) return { outcome: "not-members", userIds: strangers };
  return { outcome: "apply", changed, removed };
};
