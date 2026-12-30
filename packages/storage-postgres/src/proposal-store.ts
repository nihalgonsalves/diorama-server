import { notFound } from "@diorama-server/core/auth/authorization";
import {
  keepDecisionsFor,
  proposedAdditionsSchema,
  type SharingProposalStore,
} from "@diorama-server/core/sharing/proposal-store";
import { and, eq, gt } from "drizzle-orm";

import { recheckAccess } from "./access.ts";
import { notifyChanges } from "./change-feed.ts";
import { ago, expiresIn, expiresWithinGrant, isExpired, isLive } from "./columns.ts";
import type { Database } from "./database.ts";
import { grants, sharingProposals } from "./schema.ts";

type OwnDiorama = { dioramaId: string; principal: { id: string } };

const isOwnLive = ({ dioramaId, principal }: OwnDiorama, proposalId: string) =>
  and(
    eq(sharingProposals.id, proposalId),
    eq(sharingProposals.dioramaId, dioramaId),
    eq(sharingProposals.proposedBy, principal.id),
    isLive(sharingProposals.expiresAt),
  );

export const isPendingProposal = (access: OwnDiorama, proposalId: string) =>
  and(isOwnLive(access, proposalId), eq(sharingProposals.status, "pending"));

const isPendingFor = (dioramaId: string) =>
  and(eq(sharingProposals.dioramaId, dioramaId), eq(sharingProposals.status, "pending"));

const isRecentlyProposedBy = (userId: string, { per }: { per: Temporal.Duration }) =>
  and(eq(sharingProposals.proposedBy, userId), gt(sharingProposals.createdAt, ago(per)));

export const createPostgresSharingProposalStore = (db: Database): SharingProposalStore => ({
  replacePending: async (access, { lifetime, ...proposal }, limit) =>
    db.transaction(async (tx) => {
      const current = await recheckAccess(tx, access, "no key update");
      if (current.outcome !== "allowed") return current;
      const { dioramaId, principal } = current;
      // Revoking a grant locks it before its proposals, so the opposite order could deadlock.
      const [grant] = await tx
        .select({ id: grants.id })
        .from(grants)
        .where(eq(grants.id, proposal.grantId))
        .for("key share");
      if (!grant) return notFound;
      const recent = await tx.$count(sharingProposals, isRecentlyProposedBy(principal.id, limit));
      if (recent >= limit.count) return { outcome: "rate-limited" };
      await tx.update(sharingProposals).set({ status: "replaced" }).where(isPendingFor(dioramaId));
      await tx.insert(sharingProposals).values({
        ...proposal,
        dioramaId,
        proposedBy: principal.id,
        expiresAt: expiresWithinGrant(proposal.grantId, lifetime),
      });
      await notifyChanges(tx, [{ subjectId: dioramaId, topic: "proposals" }]);
      return { outcome: "saved" };
    }),

  findOwnLive: async (access, proposalId) => {
    const [found] = await db
      .select({
        grantId: sharingProposals.grantId,
        clientId: grants.clientId,
        additions: sharingProposals.additions,
        status: sharingProposals.status,
      })
      .from(sharingProposals)
      .innerJoin(grants, eq(grants.id, sharingProposals.grantId))
      .where(isOwnLive(access, proposalId));
    return found && { ...found, additions: proposedAdditionsSchema.parse(found.additions) };
  },

  decide: async (access, proposalId, decision) =>
    db.transaction(async (tx) => {
      const current = await recheckAccess(tx, access, "no key update");
      if (current.outcome !== "allowed") return current;
      const decided = await tx
        .update(sharingProposals)
        .set({ status: decision, expiresAt: expiresIn(keepDecisionsFor) })
        .where(isPendingProposal(current, proposalId))
        .returning({ id: sharingProposals.id });
      if (decided.length === 0) return { outcome: "proposal-ended" };
      await notifyChanges(tx, [{ subjectId: current.dioramaId, topic: "proposals" }]);
      return { outcome: "decided" };
    }),

  deleteExpired: async () => {
    await db.delete(sharingProposals).where(isExpired(sharingProposals.expiresAt));
  },
});
