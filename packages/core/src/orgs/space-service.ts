import { authorizeOrg, notFound } from "../auth/authorization.ts";
import type { OrgSession } from "../auth/session-store.ts";

import type { Org, OrgStore } from "./org-store.ts";
import type { SpaceChange, SpaceListScope, SpaceSettings, SpaceStore } from "./space-store.ts";

const byName = (one: { name: string }, other: { name: string }) =>
  one.name.localeCompare(other.name);

export const createSpaceService =
  ({ orgs, spaces }: { orgs: Pick<OrgStore, "getOrg">; spaces: SpaceStore }) =>
  (session: OrgSession, orgId: string) => {
    const { principal } = session;
    const isAdmin = authorizeOrg(session, orgId) === "allowed";

    const asMember = async <Outcome>(act: (org: Org) => Promise<Outcome>) => {
      if (principal.orgId !== orgId) return notFound;
      const org = await orgs.getOrg(orgId);
      return org.kind === "team" ? act(org) : notFound;
    };

    // Everyone is the admin of their personal org, which has no spaces.
    const asAdmin = async <Outcome>(act: (org: Org) => Promise<Outcome>) =>
      isAdmin ? asMember(act) : notFound;

    return {
      authorizeAdmin: async () => asAdmin(async () => ({ outcome: "allowed" as const })),

      list: async (scope: SpaceListScope) =>
        (scope === "all" ? asAdmin : asMember)(async (org) => {
          const { people, groups, spaces: listed } = await spaces.listSpaces(principal, scope);
          return {
            outcome: "listed" as const,
            org,
            people,
            groups: groups.toSorted(byName),
            spaces: listed.toSorted(byName),
          };
        }),

      create: async (spaceId: string, settings: SpaceSettings) =>
        asMember(async () =>
          spaces.createSpace(principal, spaceId, settings, isAdmin ? "admin" : "member"),
        ),

      change: async (change: SpaceChange) =>
        asAdmin(async () => spaces.changeSpace(principal, change)),

      listEvents: async ({ limit, offset }: { limit: number; offset: number }) =>
        asAdmin(async (org) => {
          const events = await spaces.listEvents(orgId, { limit: limit + 1, offset });
          return {
            outcome: "listed" as const,
            org,
            events: events.slice(0, limit),
            hasNext: events.length > limit,
          };
        }),
    };
  };
