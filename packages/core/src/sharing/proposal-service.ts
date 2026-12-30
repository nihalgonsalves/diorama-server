import type { DioramaAccess } from "../auth/authorization.ts";
import type { Principal } from "../auth/principal.ts";
import { type GuestRole, hasRole } from "../auth/roles.ts";
import type { ChangeFeed } from "../changes/change-feed.ts";
import { latest } from "../changes/latest.ts";
import { watchChanges } from "../changes/watch.ts";
import { dioramaAuthorizer } from "../dioramas/diorama-authorizer.ts";
import type { DioramaStore } from "../dioramas/diorama-store.ts";

import type { ProposedAccess, SharingProposalStore } from "./proposal-store.ts";
import { maxSharingEntries, subjectKey } from "./sharing-changes.ts";
import { personSearchLimit } from "./sharing-service.ts";
import type { AccessEntry, SharingStore } from "./sharing-store.ts";

export const proposalLifetime = Temporal.Duration.from({ minutes: 15 });

export const proposalRateLimit = { count: 10, per: Temporal.Duration.from({ minutes: 1 }) };

export type ProposingGrant = { id: string; sharesFromChat: boolean };

const entriesFor = async (
  sharing: SharingStore,
  access: DioramaAccess<"share">,
  additions: readonly ProposedAccess[],
): Promise<{ type: "certain"; entries: AccessEntry[] } | { type: "uncertain" }> => {
  const emails = additions.flatMap(({ to }) => (to.kind === "email" ? [to.email] : []));
  const found =
    emails.length === 0
      ? { outcome: "found" as const, matches: [] }
      : await sharing.findOrgMembersByEmail(access, emails, personSearchLimit);
  if (found.outcome !== "found") return { type: "uncertain" };
  const peopleByEmail = new Map(found.matches.map(({ email, people }) => [email, people]));

  const entries: AccessEntry[] = [];
  for (const { to, role } of additions) {
    if (to.kind === "everyone") {
      entries.push({ subject: to, role });
    } else {
      const [person, ...others] = peopleByEmail.get(to.email) ?? [];
      if (!person?.emailVerified || others.length > 0) return { type: "uncertain" };
      entries.push({ subject: { kind: "person", userId: person.userId }, role });
    }
  }
  return { type: "certain", entries };
};

export const createAgentProposalService =
  ({
    dioramas,
    proposals,
    sharing,
    changes,
  }: {
    dioramas: DioramaStore;
    proposals: SharingProposalStore;
    sharing: SharingStore;
    changes: ChangeFeed;
  }) =>
  (principal: Principal, grant: ProposingGrant) => {
    const getAllowed = dioramaAuthorizer(dioramas, principal);

    const find = async (access: DioramaAccess<"propose_sharing" | "share">, proposalId: string) => {
      const proposal = await proposals.findOwnLive(access, proposalId);
      return proposal?.grantId !== grant.id || proposal.status === "replaced"
        ? { status: "ended" as const, additions: [] }
        : { status: proposal.status, additions: proposal.additions };
    };

    const readStatus = async (...args: Parameters<typeof find>) => {
      const { status } = await find(...args);
      return { outcome: "read" as const, status };
    };

    const statusOf = async (dioramaId: string, proposalId: string) => {
      const access = await getAllowed(dioramaId, "propose_sharing");
      return access.outcome === "allowed" ? readStatus(access, proposalId) : access;
    };

    return {
      propose: async (dioramaId: string, additions: ProposedAccess[]) => {
        const access = await getAllowed(dioramaId, "propose_sharing");
        if (access.outcome !== "allowed") return access;
        const id = crypto.randomUUID();
        const saved = await proposals.replacePending(
          access,
          { id, grantId: grant.id, additions, lifetime: proposalLifetime },
          proposalRateLimit,
        );
        return saved.outcome === "saved"
          ? { outcome: "proposed" as const, id, diorama: access.diorama }
          : saved;
      },

      statusOf,

      /** Also returns when `signal` aborts, with the status at that time. */
      waitForDecision: async (dioramaId: string, proposalId: string, signal: AbortSignal) => {
        const statuses = latest<Awaited<ReturnType<typeof statusOf>>>(
          ({ send, fail }) =>
            watchChanges({
              changes,
              dioramaId,
              topic: "proposals",
              refresh: async () => {
                send(await statusOf(dioramaId, proposalId));
              },
              onError: fail,
            }),
          signal,
        );
        for await (const read of statuses) {
          if (read.outcome !== "read" || read.status !== "pending") return read;
        }
        return statusOf(dioramaId, proposalId);
      },

      prepareChatPrompt: async (dioramaId: string, additions: readonly ProposedAccess[]) => {
        const needsBrowser = { type: "needs-browser" as const };
        if (!grant.sharesFromChat) return needsBrowser;
        const access = await getAllowed(dioramaId, "share");
        if (access.outcome !== "allowed") return needsBrowser;
        const added = await entriesFor(sharing, access, additions);
        if (added.type === "uncertain") return needsBrowser;
        const { orgName } = await sharing.getSharing(access);
        return { type: "ready" as const, orgName };
      },

      approve: async (dioramaId: string, proposalId: string, chosenRole: GuestRole) => {
        const access = await getAllowed(dioramaId, "share");
        if (access.outcome !== "allowed") return access;
        const { diorama } = access;
        const { status, additions } = await find(access, proposalId);
        if (status !== "pending") return { outcome: "read" as const, status };
        const needsBrowser = { outcome: "needs-browser" as const, diorama };
        if (!grant.sharesFromChat) return needsBrowser;
        const added = await entriesFor(
          sharing,
          access,
          additions.map(({ to }) => ({ to, role: chosenRole })),
        );
        if (added.type === "uncertain") return needsBrowser;

        const { version, entries: current } = await sharing.getSharing(access);
        const entries = new Map<string, AccessEntry>(
          current.map(({ subject, role }) => [subjectKey(subject), { subject, role }]),
        );
        for (const entry of added.entries) {
          const key = subjectKey(entry.subject);
          const held = entries.get(key);
          const alreadyHasRole = held !== undefined && hasRole(held.role, entry.role);
          if (key !== diorama.ownerId && !alreadyHasRole) entries.set(key, entry);
        }
        if (entries.size > maxSharingEntries) return { outcome: "too-many-people" as const };
        const saved = await sharing.saveSharing(access, {
          baseVersion: version,
          entries: [...entries.values()],
          approvesProposalId: proposalId,
        });
        switch (saved.outcome) {
          case "saved":
            return { outcome: "shared" as const, role: chosenRole };
          case "conflict":
          case "not-members":
          case "proposal-ended": {
            // A simultaneous answer may have decided it already.
            const read = await readStatus(access, proposalId);
            return read.status === "pending" ? needsBrowser : read;
          }
          case "not-found":
          case "forbidden":
            return saved;
          default:
            return saved satisfies never;
        }
      },

      deny: async (dioramaId: string, proposalId: string) => {
        const access = await getAllowed(dioramaId, "share");
        if (access.outcome !== "allowed") return access;
        const read = await readStatus(access, proposalId);
        if (read.status !== "pending") return read;
        const denied = await proposals.deny(access, proposalId);
        if (denied.outcome === "denied") {
          return { outcome: "read" as const, status: "denied" as const };
        }
        return denied.outcome === "proposal-ended" ? readStatus(access, proposalId) : denied;
      },
    };
  };
