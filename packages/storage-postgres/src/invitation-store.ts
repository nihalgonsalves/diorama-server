import { guestRolesBelow } from "@diorama-server/core/auth/roles";
import { foldEmail, mailboxKey } from "@diorama-server/core/email/fold-email";
import { longestEmailWindow } from "@diorama-server/core/sharing/invitation-limits";
import type { EmailCounter, InvitationStore } from "@diorama-server/core/sharing/invitation-store";
import { and, eq, inArray, lte, ne } from "drizzle-orm";

import { recheckAccess } from "./access.ts";
import { ago, countInWindow, expiresIn, isExpired, isLive } from "./columns.ts";
import type { Database } from "./database.ts";
import { excluded, lowerCase, now } from "./expressions.ts";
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

const isInvitersDiorama = and(
  eq(liveDioramas.id, invitations.dioramaId),
  eq(liveDioramas.ownerId, invitations.invitedBy),
);

const isUsable = (tokenHash: string) => and(hasToken(tokenHash), isLive(invitations.expiresAt));

export const createPostgresInvitationStore = (db: Database): InvitationStore => ({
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
    db.transaction(async (tx) => {
      const current = await recheckAccess(tx, access, "no key update");
      if (current.outcome !== "allowed") return current;
      const { dioramaId, principal } = current;
      const foldedEmail = foldEmail(email);
      const guests = await tx.$count(guestAccess, eq(guestAccess.dioramaId, dioramaId));
      const others = await tx.$count(
        invitations,
        and(
          eq(invitations.dioramaId, dioramaId),
          ne(invitations.foldedEmail, foldedEmail),
          isLive(invitations.expiresAt),
        ),
      );
      if (guests + others >= maxGuestsAndInvitations) return { outcome: "too-many-guests" };
      const invitation = {
        tokenHash,
        email,
        role,
        invitedBy: principal.id,
        sentAt: null,
        expiresAt: expiresIn(lifetime),
      };
      await tx
        .insert(invitations)
        .values({ ...invitation, dioramaId, foldedEmail })
        .onConflictDoUpdate({
          target: [invitations.dioramaId, invitations.foldedEmail],
          set: invitation,
        });
      return { outcome: "saved" };
    }),

  markSent: async (tokenHash) => {
    await db.update(invitations).set({ sentAt: now }).where(hasToken(tokenHash));
  },

  discard: async (tokenHash) => {
    await db.delete(invitations).where(hasToken(tokenHash));
  },

  remove: async (access, invitationId) =>
    db.transaction(async (tx) => {
      const current = await recheckAccess(tx, access, "no key update");
      if (current.outcome !== "allowed") return current;
      await tx
        .delete(invitations)
        .where(and(eq(invitations.id, invitationId), eq(invitations.dioramaId, current.dioramaId)));
      return { outcome: "removed" };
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
      .innerJoin(liveDioramas, isInvitersDiorama)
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

  accept: async (tokenHash, principal) =>
    db.transaction(async (tx) => {
      const [found] = await tx
        .select({ dioramaId: invitations.dioramaId })
        .from(invitations)
        .where(isUsable(tokenHash));
      if (!found) return { outcome: "not-usable" };
      const { dioramaId } = found;
      const [diorama] = await tx
        .select({ orgId: dioramas.orgId, ownerId: dioramas.ownerId, deletedAt: dioramas.deletedAt })
        .from(dioramas)
        .where(eq(dioramas.id, dioramaId))
        .for("no key update");
      if (diorama?.deletedAt !== null || diorama.ownerId === null) return { outcome: "not-usable" };
      if (diorama.orgId === principal.orgId) return { outcome: "own-invitation" };
      const [invitation] = await tx
        .delete(invitations)
        .where(and(isUsable(tokenHash), eq(invitations.invitedBy, diorama.ownerId)))
        .returning();
      if (!invitation) return { outcome: "not-usable" };
      await tx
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
        });
      await entriesChanged(tx, dioramaId);
      const [org] = await tx
        .select({ slug: orgs.slug })
        .from(orgs)
        .where(eq(orgs.id, diorama.orgId));
      if (!org) throw new Error("A diorama has no org");
      return { outcome: "accepted", dioramaId, orgSlug: org.slug };
    }),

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
