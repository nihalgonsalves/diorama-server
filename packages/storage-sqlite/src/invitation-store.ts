import { guestRolesBelow } from "@diorama-server/core/auth/roles";
import { foldEmail, mailboxKey } from "@diorama-server/core/email/fold-email";
import { longestEmailWindow } from "@diorama-server/core/sharing/invitation-limits";
import type { EmailCounter, InvitationStore } from "@diorama-server/core/sharing/invitation-store";
import { and, eq, inArray, lte, ne, sql } from "drizzle-orm";

import { recheckAccess } from "./access.ts";
import { ago, countInWindow, expiresIn, isExpired, isLive } from "./columns.ts";
import { commitIf, type Database, retryWhileStale } from "./database.ts";
import { excluded, existsIn, lowerCase, now } from "./expressions.ts";
import {
  dioramas,
  dioramaVersions,
  emailCounts,
  emailOptOuts,
  guestAccess,
  invitations,
  liveDioramas,
  orgs,
  users,
} from "./schema.ts";
import { entriesChanged } from "./sharing-store.ts";

const counterRow = (counter: EmailCounter) => ({
  counts: counter.kind,
  subject:
    counter.kind === "sender"
      ? JSON.stringify([counter.account.issuer, counter.account.subject])
      : mailboxKey(counter.email),
});

const hasToken = (tokenHash: string) => eq(invitations.tokenHash, tokenHash);

const isUsable = (tokenHash: string) => and(hasToken(tokenHash), isLive(invitations.expiresAt));

export const createSqliteInvitationStore = (db: Database): InvitationStore => ({
  verifiedEmailOf: async (userId) => {
    const [user] = await db
      .select({ email: users.email })
      .from(users)
      .where(and(eq(users.id, userId), eq(users.emailVerified, true)));
    return user?.email ?? undefined;
  },

  findKnownEmails: async (ownerId, emails) => {
    const folded = emails.map(foldEmail);
    const ownDioramas = db
      .select({ id: dioramas.id })
      .from(dioramas)
      .where(eq(dioramas.ownerId, ownerId));
    const [invited, guests] = await Promise.all([
      db
        .selectDistinct({ email: invitations.foldedEmail })
        .from(invitations)
        .where(
          and(
            inArray(invitations.dioramaId, ownDioramas),
            inArray(invitations.foldedEmail, folded),
          ),
        ),
      db
        .selectDistinct({ email: lowerCase(guestAccess.invitedEmail) })
        .from(guestAccess)
        .where(
          and(
            inArray(guestAccess.dioramaId, ownDioramas),
            inArray(lowerCase(guestAccess.invitedEmail), folded),
          ),
        ),
    ]);
    return [...invited, ...guests].map(({ email }) => email);
  },

  countEmail: async (counter, limit) => {
    const counted = await db
      .insert(emailCounts)
      .values({ ...counterRow(counter), count: 1 })
      .onConflictDoUpdate({
        target: [emailCounts.counts, emailCounts.subject],
        ...countInWindow(emailCounts, limit),
      })
      .returning({ count: emailCounts.count });
    return counted.length === 0 ? "over-limit" : "counted";
  },

  save: async (access, { tokenHash, email, role, lifetime }, maxGuestsAndInvitations) =>
    retryWhileStale(async () => {
      const { current, isUnchanged } = await recheckAccess(db, access);
      if (current.outcome !== "allowed") return current;
      const { dioramaId, principal } = current;
      const foldedEmail = foldEmail(email);
      const guests = db.$count(guestAccess, eq(guestAccess.dioramaId, dioramaId));
      const others = db.$count(
        invitations,
        and(
          eq(invitations.dioramaId, dioramaId),
          ne(invitations.foldedEmail, foldedEmail),
          isLive(invitations.expiresAt),
        ),
      );
      if ((await guests) + (await others) >= maxGuestsAndInvitations) {
        return { outcome: "too-many-guests" };
      }
      const invitation = {
        tokenHash,
        email,
        role,
        invitedBy: principal.id,
        sentAt: null,
        expiresAt: expiresIn(lifetime),
      };
      const saved = await commitIf(
        db,
        and(isUnchanged, sql`${guests} + ${others} < ${maxGuestsAndInvitations}`),
        db
          .insert(invitations)
          .values({ ...invitation, dioramaId, foldedEmail })
          .onConflictDoUpdate({
            target: [invitations.dioramaId, invitations.foldedEmail],
            set: invitation,
          }),
      );
      return saved.type === "refused" ? "stale" : { outcome: "saved" };
    }),

  markSent: async (tokenHash) => {
    await db.update(invitations).set({ sentAt: now }).where(hasToken(tokenHash));
  },

  discard: async (tokenHash) => {
    await db.delete(invitations).where(hasToken(tokenHash));
  },

  remove: async (access, invitationId) =>
    retryWhileStale(async () => {
      const { current, isUnchanged } = await recheckAccess(db, access);
      if (current.outcome !== "allowed") return current;
      const removed = await commitIf(
        db,
        isUnchanged,
        db
          .delete(invitations)
          .where(
            and(eq(invitations.id, invitationId), eq(invitations.dioramaId, current.dioramaId)),
          ),
      );
      return removed.type === "refused" ? "stale" : { outcome: "removed" };
    }),

  find: async (tokenHash, reader) => {
    const [found] = await db
      .select({
        title: dioramaVersions.title,
        role: invitations.role,
        inviterEmail: users.email,
        orgId: liveDioramas.orgId,
      })
      .from(invitations)
      .innerJoin(liveDioramas, eq(liveDioramas.id, invitations.dioramaId))
      .innerJoin(dioramaVersions, eq(dioramaVersions.id, liveDioramas.currentVersionId))
      .innerJoin(users, eq(users.id, invitations.invitedBy))
      .where(isUsable(tokenHash));
    if (!found) return undefined;
    const { title, role, inviterEmail, orgId } = found;
    return {
      title: title ?? undefined,
      role,
      inviterEmail: inviterEmail ?? undefined,
      isOwn: orgId === reader.orgId,
    };
  },

  accept: async (tokenHash, principal) => {
    const [found] = await db
      .select({
        invitation: invitations,
        orgId: liveDioramas.orgId,
        orgSlug: orgs.slug,
      })
      .from(invitations)
      .innerJoin(
        liveDioramas,
        and(
          eq(liveDioramas.id, invitations.dioramaId),
          eq(liveDioramas.ownerId, invitations.invitedBy),
        ),
      )
      .innerJoin(orgs, eq(orgs.id, liveDioramas.orgId))
      .where(isUsable(tokenHash));
    if (!found) return { outcome: "not-usable" };
    const { invitation, orgId, orgSlug } = found;
    if (orgId === principal.orgId) return { outcome: "own-invitation" };
    const { dioramaId } = invitation;
    const accepted = await commitIf(
      db,
      and(
        existsIn(invitations, isUsable(tokenHash)),
        existsIn(
          liveDioramas,
          and(eq(liveDioramas.id, dioramaId), eq(liveDioramas.ownerId, invitation.invitedBy)),
        ),
      ),
      db.delete(invitations).where(hasToken(tokenHash)),
      db
        .insert(guestAccess)
        .values({
          dioramaId,
          userId: principal.id,
          role: invitation.role,
          invitedEmail: invitation.email,
          grantedBy: invitation.invitedBy,
        })
        .onConflictDoUpdate({
          target: [guestAccess.dioramaId, guestAccess.userId],
          set: {
            role: excluded(guestAccess.role),
            invitedEmail: excluded(guestAccess.invitedEmail),
            grantedBy: excluded(guestAccess.grantedBy),
            grantedAt: excluded(guestAccess.grantedAt),
          },
          setWhere: inArray(guestAccess.role, guestRolesBelow(invitation.role)),
        }),
      ...entriesChanged(db, dioramaId),
    );
    return accepted.type === "refused"
      ? { outcome: "not-usable" }
      : { outcome: "accepted", dioramaId, orgSlug };
  },

  optOut: async (email) => {
    await db
      .insert(emailOptOuts)
      .values({ foldedEmail: foldEmail(email) })
      .onConflictDoNothing();
  },

  isOptedOut: async (email) =>
    (await db.$count(emailOptOuts, eq(emailOptOuts.foldedEmail, foldEmail(email)))) > 0,

  deleteExpired: async () => {
    await db.delete(invitations).where(isExpired(invitations.expiresAt));
    await db.delete(emailCounts).where(lte(emailCounts.windowStart, ago(longestEmailWindow)));
  },
});
