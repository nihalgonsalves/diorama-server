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
  ChangeGuestOutcome,
  SharingStore,
  StoredAccessEntry,
} from "@diorama-server/core/sharing/sharing-store";
import { and, eq, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { isEntryOf, isEveryoneEntry, isUsableBy, lockMembers, recheckAccess } from "./access.ts";
import { librariesWith, notifyChanges, personLibraryOf } from "./change-feed.ts";
import { countInWindow, expiresIn, isGuestRow, isLive, sameMembership } from "./columns.ts";
import { lockPageData } from "./data-store.ts";
import type { Database, Transaction } from "./database.ts";
import { excluded } from "./expressions.ts";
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

const subjectColumns = (subject: AccessSubject) => ({
  subject: subject.kind,
  userId: subject.kind === "person" ? subject.userId : null,
});

const subjectFromRow = (userId: string | null): AccessSubject =>
  userId === null ? { kind: "everyone" } : { kind: "person", userId };

const isEntryFor = (subject: AccessSubject) =>
  subject.kind === "everyone" ? isEveryoneEntry : isEntryOf(subject.userId);

const personFromRow = (row: { userId: string; name: string | null; email: string | null }) => ({
  userId: row.userId,
  name: row.name ?? undefined,
  email: row.email ?? undefined,
});

const owners = alias(users, "owners");

export const entriesChanged = async (
  tx: Transaction,
  dioramaId: string,
  changedGuests: { userId: string }[] = [],
) => {
  await tx
    .update(dioramas)
    .set({ accessVersion: sql`${dioramas.accessVersion} + 1` })
    .where(eq(dioramas.id, dioramaId));
  // Page data writes read access after they take this lock, so later ones see the change.
  await lockPageData(tx, dioramaId);
  await notifyChanges(tx, [
    { subjectId: dioramaId, topic: "access" },
    ...(await librariesWith(tx, [dioramaId])),
    ...changedGuests.map(personLibraryOf),
  ]);
};

const listGuests = async (db: Database | Transaction, dioramaId: string) => {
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
    .orderBy(sql`lower(coalesce(${users.name}, ${users.email}))`, guestAccess.userId);
  return rows.map(({ role, invitedEmail, ...person }) =>
    Object.assign(personFromRow(person), { role, invitedEmail: invitedEmail ?? undefined }),
  );
};

const listInvitations = async (db: Database | Transaction, dioramaId: string) => {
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

const readSharing = async (
  db: Database | Transaction,
  dioramaId: string,
): Promise<DioramaSharing> => {
  // One statement, so that the version belongs to the entries.
  const rows = await db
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
    // Not by when access was given, as changing a role would move the person.
    .orderBy(sql`lower(coalesce(${users.name}, ${users.email}))`, dioramaAccess.userId);
  const [first] = rows;
  if (!first) throw new Error("The diorama was purged or moved into a space");
  return {
    version: first.version,
    orgName: first.orgName,
    orgKind: first.orgKind,
    owner: personFromRow(first.owner),
    entries: rows.flatMap((row): StoredAccessEntry[] => {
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
    }),
    guests: await listGuests(db, dioramaId),
    invitations: await listInvitations(db, dioramaId),
  };
};

const changeGuest = async (
  db: Database,
  access: DioramaAccess<"share">,
  change: (tx: Transaction, dioramaId: string) => Promise<{ userId: string }[]>,
): Promise<ChangeGuestOutcome> =>
  db.transaction(async (tx) => {
    const current = await recheckAccess(tx, access, "no key update");
    if (current.outcome !== "allowed") return current;
    const { dioramaId } = current;
    const changed = await change(tx, dioramaId);
    if (changed.length === 0) {
      return { outcome: "not-a-guest", current: await readSharing(tx, dioramaId) };
    }
    await entriesChanged(tx, dioramaId, changed);
    return { outcome: "saved", ...(await readSharing(tx, dioramaId)) };
  });

export const createPostgresSharingStore = (db: Database): SharingStore => ({
  getSharing: async ({ dioramaId }) => readSharing(db, dioramaId),

  saveSharing: async (access, { baseVersion, entries, approvesProposalId }) =>
    db.transaction(async (tx) => {
      const memberIds = await lockMembers(tx, access.principal.orgId, [
        access.principal.id,
        ...peopleIn(entries),
      ]);
      const current = await recheckAccess(tx, access, "no key update");
      if (current.outcome !== "allowed") return current;
      const { dioramaId, diorama, principal } = current;

      const stored = await tx
        .select({ userId: dioramaAccess.userId, role: dioramaAccess.role })
        .from(dioramaAccess)
        .where(eq(dioramaAccess.dioramaId, dioramaId));
      const [{ version } = {}] = await tx
        .select({ version: dioramas.accessVersion })
        .from(dioramas)
        .where(eq(dioramas.id, dioramaId));
      if (version === undefined) throw new Error("A locked diorama has no row");
      const decision = decideSharing(
        { baseVersion, entries },
        {
          version,
          entries: stored.map(({ userId, role }) => ({ subject: subjectFromRow(userId), role })),
          memberIds,
        },
      );
      if (decision.outcome === "conflict") {
        return { outcome: "conflict", current: await readSharing(tx, dioramaId) };
      }
      if (decision.outcome === "not-members") return decision;
      if (approvesProposalId !== undefined) {
        const approved = await tx
          .update(sharingProposals)
          .set({ status: "approved", expiresAt: expiresIn(keepDecisionsFor) })
          .where(isPendingProposal(current, approvesProposalId))
          .returning({ id: sharingProposals.id });
        if (approved.length === 0) return { outcome: "proposal-ended" };
        await notifyChanges(tx, [{ subjectId: dioramaId, topic: "proposals" }]);
      }
      if (decision.outcome === "unchanged") {
        return { outcome: "saved", ...(await readSharing(tx, dioramaId)) };
      }

      const { changed, removed } = decision;
      if (removed.length > 0) {
        await tx
          .delete(dioramaAccess)
          .where(and(eq(dioramaAccess.dioramaId, dioramaId), or(...removed.map(isEntryFor))));
      }
      if (changed.length > 0) {
        await tx
          .insert(dioramaAccess)
          .values(
            changed.map(({ subject, role }) =>
              Object.assign(subjectColumns(subject), {
                role,
                dioramaId,
                orgId: diorama.orgId,
                grantedBy: principal.id,
              }),
            ),
          )
          .onConflictDoUpdate({
            target: [dioramaAccess.dioramaId, dioramaAccess.subject, dioramaAccess.userId],
            set: {
              role: excluded(dioramaAccess.role),
              grantedBy: excluded(dioramaAccess.grantedBy),
              grantedAt: excluded(dioramaAccess.grantedAt),
            },
          });
      }
      await entriesChanged(tx, dioramaId);
      return { outcome: "saved", ...(await readSharing(tx, dioramaId)) };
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
    const found = await db
      .select({
        searchedEmail: sql<string>`searched.email`,
        userId: users.id,
        name: users.name,
        email: users.email,
        emailVerified: users.emailVerified,
        memberSince: memberships.createdAt,
      })
      .from(sql`unnest(${sql.param(emails)}::text[]) as searched (email)`)
      .innerJoin(users, eq(sql`lower(${users.email})`, sql`lower(searched.email)`))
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
    changeGuest(db, access, async (tx, dioramaId) =>
      tx
        .update(guestAccess)
        .set({ role })
        .where(isGuestRow(dioramaId, userId))
        .returning({ userId: guestAccess.userId }),
    ),

  removeGuest: async (access, userId) =>
    changeGuest(db, access, async (tx, dioramaId) =>
      tx
        .delete(guestAccess)
        .where(isGuestRow(dioramaId, userId))
        .returning({ userId: guestAccess.userId }),
    ),

  removeOwnAccess: async (access) =>
    db.transaction(async (tx) => {
      const current = await recheckAccess(tx, access, "no key update");
      if (current.outcome !== "allowed") return current;
      const { dioramaId, principal } = current;
      const entries = await tx
        .delete(dioramaAccess)
        .where(and(eq(dioramaAccess.dioramaId, dioramaId), isEntryOf(principal.id)))
        .returning({ userId: dioramaAccess.userId });
      const guests = await tx
        .delete(guestAccess)
        .where(isGuestRow(dioramaId, principal.id))
        .returning({ userId: guestAccess.userId });
      if (entries.length + guests.length === 0) return { outcome: "no-entry" };
      await entriesChanged(tx, dioramaId, guests);
      return { outcome: "removed" };
    }),

  moveDiorama: async (access, to) =>
    db.transaction(async (tx) => {
      const { principal } = access;
      await lockMembers(tx, principal.orgId, [principal.id], "share");
      // Changing a space's audience locks the space before its dioramas.
      const usable =
        to.type === "space"
          ? await tx
              .select({ id: spaces.id })
              .from(spaces)
              .where(and(eq(spaces.id, to.spaceId), isUsableBy(principal)))
              .for("share")
          : [];
      const current = await recheckAccess(tx, access, "no key update");
      if (current.outcome !== "allowed") return current;
      const { dioramaId, diorama } = current;
      if (isAlreadyAt(to, diorama, principal.id)) return { outcome: "moved" };
      if (to.type === "space" && usable.length === 0) return { outcome: "space-not-usable" };

      await tx
        .update(dioramas)
        .set(ownerColumnsAt(to, principal.id))
        .where(eq(dioramas.id, dioramaId));
      await tx.delete(dioramaAccess).where(eq(dioramaAccess.dioramaId, dioramaId));
      await tx.delete(invitations).where(eq(invitations.dioramaId, dioramaId));
      await tx.delete(sharingProposals).where(eq(sharingProposals.dioramaId, dioramaId));
      const guests = await tx
        .delete(guestAccess)
        .where(eq(guestAccess.dioramaId, dioramaId))
        .returning({ userId: guestAccess.userId });
      await entriesChanged(tx, dioramaId, guests);
      await notifyChanges(tx, [{ subjectId: dioramaId, topic: "proposals" }]);
      return { outcome: "moved" };
    }),
});
