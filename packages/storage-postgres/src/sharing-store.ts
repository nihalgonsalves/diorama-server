import { decideSharing, peopleIn } from "@diorama-server/core/sharing/sharing-changes";
import type {
  AccessSubject,
  DioramaSharing,
  SharingStore,
  StoredAccessEntry,
} from "@diorama-server/core/sharing/sharing-store";
import { and, eq, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { isEntryOf, isEveryoneEntry, lockMembers, recheckAccess } from "./access.ts";
import { notifyChange } from "./change-feed.ts";
import { countInWindow, sameMembership } from "./columns.ts";
import { lockPageData } from "./data-store.ts";
import type { Database, Transaction } from "./database.ts";
import { excluded } from "./expressions.ts";
import { dioramaAccess, dioramas, memberships, orgs, personSearches, users } from "./schema.ts";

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

const entriesChanged = async (tx: Transaction, dioramaId: string) => {
  await tx
    .update(dioramas)
    .set({ accessVersion: sql`${dioramas.accessVersion} + 1` })
    .where(eq(dioramas.id, dioramaId));
  // Page data writes read access after they take this lock, so later ones see the change.
  await lockPageData(tx, dioramaId);
  await notifyChange(tx, dioramaId, "access", {});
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
  if (!first) throw new Error("The diorama was purged");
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
  };
};

export const createPostgresSharingStore = (db: Database): SharingStore => ({
  getSharing: async ({ dioramaId }) => readSharing(db, dioramaId),

  saveSharing: async (access, { baseVersion, entries }) =>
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
      if (decision.outcome === "unchanged") {
        return { outcome: "saved", ...(await readSharing(tx, dioramaId)) };
      }
      if (decision.outcome === "not-members") return decision;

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

  removeOwnEntry: async (access) =>
    db.transaction(async (tx) => {
      const current = await recheckAccess(tx, access, "no key update");
      if (current.outcome !== "allowed") return current;
      const { dioramaId, principal } = current;
      const removed = await tx
        .delete(dioramaAccess)
        .where(and(eq(dioramaAccess.dioramaId, dioramaId), isEntryOf(principal.id)))
        .returning({ userId: dioramaAccess.userId });
      if (removed.length === 0) return { outcome: "no-entry" };
      await entriesChanged(tx, dioramaId);
      return { outcome: "removed" };
    }),
});
