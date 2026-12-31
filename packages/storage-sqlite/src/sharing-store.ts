import type { DioramaAccess } from "@diorama-server/core/auth/authorization";
import { keepDecisionsFor } from "@diorama-server/core/sharing/proposal-store";
import {
  decideSharing,
  isAlreadyAt,
  ownerColumnsAt,
  peopleIn,
} from "@diorama-server/core/sharing/sharing-changes";
import type {
  AccessSubject,
  DioramaSharing,
  Person,
  ChangeGuestOutcome,
  Guest,
  SharingStore,
  StoredAccessEntry,
} from "@diorama-server/core/sharing/sharing-store";
import { and, count, eq, or, type SQL, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { alias } from "drizzle-orm/sqlite-core";

import { isEntryOf, isEveryoneEntry, isUsableBy, recheckAccess } from "./access.ts";
import { recordChange, recordLibraryChange } from "./changes.ts";
import { countInWindow, expiresIn, isGuestRow, isLive, sameMembership } from "./columns.ts";
import { commitIf, type Database, retryWhileStale } from "./database.ts";
import { eachOf, existsIn, foldCase, isAmong, now, selectRows } from "./expressions.ts";
import { isPendingProposal } from "./proposal-store.ts";
import {
  dioramaAccess,
  dioramas,
  guestAccess,
  invitations,
  memberships,
  orgs,
  personSearches,
  sharingProposals,
  spaces,
  users,
} from "./schema.ts";

const areEntriesOf = (subjects: AccessSubject[]) =>
  or(
    subjects.some(({ kind }) => kind === "everyone") ? isEveryoneEntry : undefined,
    and(
      eq(dioramaAccess.subject, "person"),
      isAmong(
        dioramaAccess.userId,
        subjects.flatMap((subject) => (subject.kind === "person" ? [subject.userId] : [])),
      ),
    ),
  );

const personFromRow = (row: { userId: string; name: string | null; email: string | null }) => ({
  userId: row.userId,
  name: row.name ?? undefined,
  email: row.email ?? undefined,
});

const owners = alias(users, "owners");

/** Run it while a guest whose access changes still has a row. */
export const entriesChanged = (db: Database, dioramaId: string) =>
  [
    db
      .update(dioramas)
      .set({ accessVersion: sql`${dioramas.accessVersion} + 1` })
      .where(eq(dioramas.id, dioramaId)),
    recordChange(db, { subjectId: dioramaId, topic: "access", change: {} }),
    ...recordLibraryChange(db, eq(dioramas.id, dioramaId)),
  ] as const;

const sortKeyOf = ({ name, email }: Person) => foldCase(name ?? email ?? "");

const nameToSortBy = ({ subject }: StoredAccessEntry) =>
  subject.kind === "everyone" ? undefined : sortKeyOf(subject);

const byName = (one: StoredAccessEntry, other: StoredAccessEntry) => {
  const [first, second] = [nameToSortBy(one), nameToSortBy(other)];
  if (first === undefined || second === undefined)
    return Number(first === undefined) - Number(second === undefined);
  return first.localeCompare(second);
};

const listGuests = async (db: Database, dioramaId: string): Promise<Guest[]> => {
  const rows = await db
    .select({
      userId: guestAccess.userId,
      name: users.name,
      email: users.email,
      role: guestAccess.role,
      invitedEmail: guestAccess.invitedEmail,
    })
    .from(guestAccess)
    .innerJoin(users, eq(users.id, guestAccess.userId))
    .where(eq(guestAccess.dioramaId, dioramaId))
    .orderBy(guestAccess.userId);
  return rows
    .map(({ role, invitedEmail, ...person }) =>
      Object.assign(personFromRow(person), { role, invitedEmail: invitedEmail ?? undefined }),
    )
    .toSorted((one, other) => sortKeyOf(one).localeCompare(sortKeyOf(other)));
};

const listInvitations = async (db: Database, dioramaId: string) => {
  const rows = await db
    .select({
      id: invitations.id,
      email: invitations.email,
      role: invitations.role,
      sentAt: invitations.sentAt,
      expiresAt: invitations.expiresAt,
    })
    .from(invitations)
    .where(and(eq(invitations.dioramaId, dioramaId), isLive(invitations.expiresAt)))
    .orderBy(invitations.foldedEmail);
  return rows.map(({ sentAt, ...invitation }) =>
    Object.assign(invitation, { sentAt: sentAt ?? undefined }),
  );
};

const readSharing = async (db: Database, dioramaId: string): Promise<DioramaSharing> => {
  // One statement, so that the version belongs to the entries.
  const entryRows = db
    .select({
      version: dioramas.accessVersion,
      orgName: orgs.name,
      orgKind: orgs.kind,
      owner: { userId: owners.id, name: owners.name, email: owners.email },
      subject: dioramaAccess.subject,
      userId: dioramaAccess.userId,
      role: dioramaAccess.role,
      name: users.name,
      email: users.email,
      grantedBy: dioramaAccess.grantedBy,
      grantedAt: dioramaAccess.grantedAt,
    })
    .from(dioramas)
    .innerJoin(orgs, eq(orgs.id, dioramas.orgId))
    .innerJoin(owners, eq(owners.id, dioramas.ownerId))
    .leftJoin(dioramaAccess, eq(dioramaAccess.dioramaId, dioramas.id))
    .leftJoin(users, eq(users.id, dioramaAccess.userId))
    .where(eq(dioramas.id, dioramaId))
    .orderBy(dioramaAccess.userId);
  const [rows, guests, pending] = await Promise.all([
    entryRows,
    listGuests(db, dioramaId),
    listInvitations(db, dioramaId),
  ]);
  const [first] = rows;
  if (!first) throw new Error("The diorama was purged or moved into a space");
  return {
    version: first.version,
    orgName: first.orgName,
    orgKind: first.orgKind,
    owner: personFromRow(first.owner),
    // Not by when access was given, as changing a role would move the person.
    entries: rows
      .flatMap((row): StoredAccessEntry[] => {
        const { subject, userId, role, grantedBy, grantedAt } = row;
        if (subject === null || role === null || grantedAt === null) return [];
        const granted = { role, grantedBy: grantedBy ?? undefined, grantedAt };
        if (userId === null) return [{ ...granted, subject: { kind: "everyone" } }];
        return [
          {
            ...granted,
            subject: {
              kind: "person",
              ...personFromRow({ userId, name: row.name, email: row.email }),
            },
          },
        ];
      })
      .toSorted(byName),
    guests,
    invitations: pending,
  };
};

const changeGuest = async (
  db: Database,
  access: DioramaAccess<"share">,
  userId: string,
  changeTo: (isGuest: SQL | undefined) => BatchItem<"sqlite">,
): Promise<ChangeGuestOutcome> =>
  retryWhileStale(async () => {
    const { current, isUnchanged } = await recheckAccess(db, access);
    if (current.outcome !== "allowed") return current;
    const { dioramaId } = current;
    const isGuest = isGuestRow(dioramaId, userId);
    if ((await db.$count(guestAccess, isGuest)) === 0) {
      return { outcome: "not-a-guest", current: await readSharing(db, dioramaId) };
    }
    const changed = await commitIf(
      db,
      and(isUnchanged, existsIn(guestAccess, isGuest)),
      ...entriesChanged(db, dioramaId),
      changeTo(isGuest),
    );
    return changed.type === "refused"
      ? "stale"
      : { outcome: "saved", ...(await readSharing(db, dioramaId)) };
  });

export const createSqliteSharingStore = (db: Database): SharingStore => ({
  getSharing: async ({ dioramaId }) => readSharing(db, dioramaId),

  saveSharing: async (access, { baseVersion, entries, approvesProposalId }) =>
    retryWhileStale(async () => {
      const { current, isUnchanged } = await recheckAccess(db, access);
      if (current.outcome !== "allowed") return current;
      const { dioramaId, diorama, principal } = current;

      const people = peopleIn(entries);
      const areMembers = and(
        eq(memberships.orgId, diorama.orgId),
        isAmong(memberships.userId, people),
      );
      const [stored, members] = await Promise.all([
        readSharing(db, dioramaId),
        db.select({ userId: memberships.userId }).from(memberships).where(areMembers),
      ]);
      const decision = decideSharing(
        { baseVersion, entries },
        {
          version: stored.version,
          entries: stored.entries.map(({ subject, role }) => ({ subject, role })),
          memberIds: new Set(members.map(({ userId }) => userId)),
        },
      );
      if (decision.outcome === "conflict") return { outcome: "conflict", current: stored };
      if (decision.outcome === "not-members") return decision;
      if (decision.outcome === "unchanged" && approvesProposalId === undefined) {
        return { outcome: "saved", ...stored };
      }

      const isSameSharing = existsIn(
        dioramas,
        and(eq(dioramas.id, dioramaId), eq(dioramas.accessVersion, stored.version)),
      );
      const isPending =
        approvesProposalId === undefined
          ? undefined
          : isPendingProposal(current, approvesProposalId);
      if (isPending && (await db.$count(sharingProposals, isPending)) === 0) {
        return { outcome: "proposal-ended" };
      }
      const isStillPending = isPending && existsIn(sharingProposals, isPending);
      const approval = isPending
        ? [
            db
              .update(sharingProposals)
              .set({ status: "approved", expiresAt: expiresIn(keepDecisionsFor) })
              .where(isPending),
            recordChange(db, { subjectId: dioramaId, topic: "proposals", change: {} }),
          ]
        : [];
      if (decision.outcome === "unchanged") {
        const approved = await commitIf(
          db,
          and(isUnchanged, isStillPending, isSameSharing),
          ...approval,
        );
        return approved.type === "refused" ? "stale" : { outcome: "saved", ...stored };
      }

      const { changed, removed } = decision;
      const replaced = [...removed, ...changed.map(({ subject }) => subject)];
      const saved = await commitIf(
        db,
        and(
          isUnchanged,
          isStillPending,
          isSameSharing,
          sql`(${db.select({ count: count() }).from(memberships).where(areMembers)}) = ${members.length}`,
        ),
        db
          .delete(dioramaAccess)
          .where(and(eq(dioramaAccess.dioramaId, dioramaId), areEntriesOf(replaced))),
        db.insert(dioramaAccess).select(
          selectRows(
            dioramaAccess,
            changed.map(({ subject, role }) => ({
              subject: subject.kind,
              userId: subject.kind === "person" ? subject.userId : null,
              role,
              dioramaId,
              orgId: diorama.orgId,
              grantedBy: principal.id,
            })),
            { grantedAt: now },
          ),
        ),
        ...approval,
        ...entriesChanged(db, dioramaId),
      );
      return saved.type === "refused"
        ? "stale"
        : { outcome: "saved", ...(await readSharing(db, dioramaId)) };
    }),

  findOrgMembersByEmail: async ({ principal }, emails, limit) => {
    if (emails.length > limit.count) return { outcome: "rate-limited" };
    const counted = await db
      .insert(personSearches)
      .values({ userId: principal.id, count: emails.length })
      .onConflictDoUpdate({
        target: personSearches.userId,
        ...countInWindow(personSearches, limit, emails.length),
      })
      .returning({ userId: personSearches.userId });
    if (counted.length === 0) return { outcome: "rate-limited" };
    const searched = emails.map((email) => ({ email, folded: foldCase(email) }));
    const found = await db
      .select({
        searchedEmail: sql`searched.value ->> 'email'`.mapWith(String),
        userId: users.id,
        name: users.name,
        email: users.email,
        emailVerified: users.emailVerified,
        memberSince: memberships.createdAt,
      })
      .from(sql`${eachOf(searched)} as searched`)
      .innerJoin(users, eq(users.foldedEmail, sql`searched.value ->> 'folded'`))
      .innerJoin(
        memberships,
        sameMembership(memberships, { userId: users.id, orgId: principal.orgId }),
      )
      .orderBy(memberships.createdAt, users.id);
    const peopleByEmail = Map.groupBy(found, ({ searchedEmail }) => searchedEmail);
    return {
      outcome: "found",
      matches: emails.map((email) => ({
        email,
        people: (peopleByEmail.get(email) ?? []).map(({ memberSince, emailVerified, ...person }) =>
          Object.assign(personFromRow(person), { memberSince, emailVerified }),
        ),
      })),
    };
  },

  setGuestRole: async (access, userId, role) =>
    changeGuest(db, access, userId, (isGuest) =>
      db.update(guestAccess).set({ role }).where(isGuest),
    ),

  removeGuest: async (access, userId) =>
    changeGuest(db, access, userId, (isGuest) => db.delete(guestAccess).where(isGuest)),

  removeOwnAccess: async (access) =>
    retryWhileStale(async () => {
      const { current, isUnchanged } = await recheckAccess(db, access);
      if (current.outcome !== "allowed") return current;
      const { dioramaId, principal } = current;
      const isOwnEntry = and(eq(dioramaAccess.dioramaId, dioramaId), isEntryOf(principal.id));
      const isGuest = isGuestRow(dioramaId, principal.id);
      const [entries, guests] = await Promise.all([
        db.$count(dioramaAccess, isOwnEntry),
        db.$count(guestAccess, isGuest),
      ]);
      if (entries + guests === 0) return { outcome: "no-entry" };
      const removed = await commitIf(
        db,
        isUnchanged,
        ...entriesChanged(db, dioramaId),
        db.delete(dioramaAccess).where(isOwnEntry),
        db.delete(guestAccess).where(isGuest),
      );
      return removed.type === "refused" ? "stale" : { outcome: "removed" };
    }),

  moveDiorama: async (access, to) =>
    retryWhileStale(async () => {
      const { current, isUnchanged } = await recheckAccess(db, access);
      if (current.outcome !== "allowed") return current;
      const { dioramaId, diorama, principal } = current;
      if (isAlreadyAt(to, diorama, principal.id)) return { outcome: "moved" };
      const isDestination =
        to.type === "space" ? and(eq(spaces.id, to.spaceId), isUsableBy(principal)) : undefined;
      if (isDestination && (await db.$count(spaces, isDestination)) === 0) {
        return { outcome: "space-not-usable" };
      }
      const moved = await commitIf(
        db,
        and(isUnchanged, isDestination && existsIn(spaces, isDestination)),
        ...entriesChanged(db, dioramaId),
        recordChange(db, { subjectId: dioramaId, topic: "proposals", change: {} }),
        db.update(dioramas).set(ownerColumnsAt(to, principal.id)).where(eq(dioramas.id, dioramaId)),
        db.delete(dioramaAccess).where(eq(dioramaAccess.dioramaId, dioramaId)),
        db.delete(invitations).where(eq(invitations.dioramaId, dioramaId)),
        db.delete(sharingProposals).where(eq(sharingProposals.dioramaId, dioramaId)),
        db.delete(guestAccess).where(eq(guestAccess.dioramaId, dioramaId)),
      );
      return moved.type === "refused" ? "stale" : { outcome: "moved" };
    }),
});
