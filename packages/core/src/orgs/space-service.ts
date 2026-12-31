import { authorizeOrg, notFound } from "../auth/authorization.ts";
import type { OrgSession } from "../auth/session-store.ts";

import type { OrgStore } from "./org-store.ts";
import type { SpaceChange, SpaceListScope, SpaceSettings, SpaceStore } from "./space-store.ts";

export const memberSpaceLimit = { count: 20, per: Temporal.Duration.from({ hours: 1 }) };

const byName = (one: { name: string }, other: { name: string }) =>
  one.name.localeCompare(other.name);

export const createSpaceService =
  ({ orgs, spaces }: { orgs: Pick<OrgStore, "getOrg">; spaces: SpaceStore }) =>
  (session: OrgSession, orgId: string) => {
    const { principal } = session;
    const isAdmin = authorizeOrg(session, orgId) === "allowed";

    const authorizeMember = async (): Promise<"allowed" | "refused"> =>
      principal.orgId === orgId && (await orgs.getOrg(orgId)).kind === "team"
        ? "allowed"
        : "refused";

    // Everyone is the admin of their personal org, which has no spaces.
    const authorizeAdmin = async () => (isAdmin ? authorizeMember() : "refused");

    const asMember = async <Outcome>(act: () => Promise<Outcome>) =>
      (await authorizeMember()) === "allowed" ? act() : notFound;

    const asAdmin = async <Outcome>(act: () => Promise<Outcome>) =>
      (await authorizeAdmin()) === "allowed" ? act() : notFound;

    return {
      authorizeAdmin,

      list: async (scope: SpaceListScope) =>
        (scope === "all" ? asAdmin : asMember)(async () => {
          const { people, groups, spaces: listed } = await spaces.listSpaces(principal, scope);
          return {
            outcome: "listed" as const,
            people,
            groups: groups.toSorted(byName),
            spaces: listed.toSorted(byName),
          };
        }),

      create: async (spaceId: string, settings: SpaceSettings) =>
        asMember(async () =>
          spaces.createSpace(
            principal,
            spaceId,
            settings,
            isAdmin ? { type: "admin" } : { type: "member", limit: memberSpaceLimit },
          ),
        ),

      change: async (change: SpaceChange) =>
        asAdmin(async () => spaces.changeSpace(principal, change)),

      listEvents: async ({ limit, offset }: { limit: number; offset: number }) =>
        asAdmin(async () => {
          const events = await spaces.listEvents(orgId, { limit: limit + 1, offset });
          return {
            outcome: "listed" as const,
            events: events.slice(0, limit),
            hasNext: events.length > limit,
          };
        }),
    };
  };
