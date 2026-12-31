import { authorizeOrg, notFound } from "../auth/authorization.ts";
import type { OrgSession } from "../auth/session-store.ts";

import type { OrgStore } from "./org-store.ts";
import type { SpaceChange, SpaceSettings, SpaceStore } from "./space-store.ts";

const byName = (one: { name: string }, other: { name: string }) =>
  one.name.localeCompare(other.name);

export const createSpaceService =
  ({ orgs, spaces }: { orgs: Pick<OrgStore, "getOrg">; spaces: SpaceStore }) =>
  (session: OrgSession, orgId: string) => {
    const { principal } = session;

    const authorizeAdmin = async (): Promise<"allowed" | "refused"> => {
      if (authorizeOrg(session, orgId) === "refused") return "refused";
      // Everyone is the admin of their personal org, which has no spaces.
      return (await orgs.getOrg(orgId)).kind === "team" ? "allowed" : "refused";
    };

    const asAdmin = async <Outcome>(act: () => Promise<Outcome>) =>
      (await authorizeAdmin()) === "allowed" ? act() : notFound;

    return {
      authorizeAdmin,

      list: async () =>
        asAdmin(async () => {
          const { people, groups, spaces: listed } = await spaces.listSpaces(principal);
          return {
            outcome: "listed" as const,
            people,
            groups: groups.toSorted(byName),
            spaces: listed.toSorted(byName),
          };
        }),

      create: async (settings: SpaceSettings) =>
        asAdmin(async () => spaces.createSpace(principal, settings)),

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
