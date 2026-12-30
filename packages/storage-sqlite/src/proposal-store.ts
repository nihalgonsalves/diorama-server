import {
  keepDecisionsFor,
  proposedAdditionsSchema,
  type SharingProposalStore,
} from "@diorama-server/core/sharing/proposal-store";
import { and, eq, gt } from "drizzle-orm";

import { recheckAccess } from "./access.ts";
import { recordChange } from "./changes.ts";
import { ago, expiresIn, expiresWithinGrant, isExpired, isLive } from "./columns.ts";
import { commitIf, type Database, retryWhileStale } from "./database.ts";
import { existsIn } from "./expressions.ts";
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

export const createSqliteSharingProposalStore = (db: Database): SharingProposalStore => ({
  replacePending: async (access, { lifetime, ...proposal }, limit) =>
    retryWhileStale(async () => {
      const { current, isUnchanged } = await recheckAccess(db, access);
      if (current.outcome !== "allowed") return current;
      const { dioramaId, principal } = current;
      const recent = await db.$count(sharingProposals, isRecentlyProposedBy(principal.id, limit));
      if (recent >= limit.count) return { outcome: "rate-limited" };
      const saved = await commitIf(
        db,
        isUnchanged,
        db.update(sharingProposals).set({ status: "replaced" }).where(isPendingFor(dioramaId)),
        db.insert(sharingProposals).values({
          ...proposal,
          dioramaId,
          proposedBy: principal.id,
          expiresAt: expiresWithinGrant(proposal.grantId, lifetime),
        }),
        recordChange(db, { subjectId: dioramaId, topic: "proposals", change: {} }),
      );
      return saved.type === "refused" ? "stale" : { outcome: "saved" };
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
    retryWhileStale(async () => {
      const { current, isUnchanged } = await recheckAccess(db, access);
      if (current.outcome !== "allowed") return current;
      const isPending = isPendingProposal(current, proposalId);
      if ((await db.$count(sharingProposals, isPending)) === 0) {
        return { outcome: "proposal-ended" };
      }
      const decided = await commitIf(
        db,
        and(isUnchanged, existsIn(sharingProposals, isPending)),
        db
          .update(sharingProposals)
          .set({ status: decision, expiresAt: expiresIn(keepDecisionsFor) })
          .where(isPending),
        recordChange(db, { subjectId: current.dioramaId, topic: "proposals", change: {} }),
      );
      return decided.type === "refused" ? "stale" : { outcome: "decided" };
    }),

  deleteExpired: async () => {
    await db.delete(sharingProposals).where(isExpired(sharingProposals.expiresAt));
  },
});
