import type { Query, WriteBatch } from "@diorama-server/protocol/data";

import { authorize, notFound } from "../auth/authorization.ts";
import type { Principal } from "../auth/principal.ts";
import { dioramaAuthorizer } from "../dioramas/diorama-authorizer.ts";
import type { DioramaStore } from "../dioramas/diorama-store.ts";

import type { DataAccess } from "./data-rules.ts";
import type { DataStore, QueryOptions } from "./data-store.ts";

export const createDataService = ({
  dioramas,
  data,
}: {
  dioramas: DioramaStore;
  data: DataStore;
}) => {
  const withContributors = async <Read>(access: DataAccess, read: Read) => ({
    ...read,
    contributors: await dioramas.listContributors(access),
  });

  return (principal: Principal) => {
    const getAllowed = dioramaAuthorizer(dioramas, principal);
    const withAccess = async <T>(dioramaId: string, run: (access: DataAccess) => Promise<T>) => {
      const diorama = await dioramas.getDataRules(dioramaId, principal);
      const access = authorize(principal, "read", diorama);
      return access.outcome === "allowed"
        ? { ...(await run(access)), role: access.role }
        : notFound;
    };

    return {
      get: async (dioramaId: string, path: string) =>
        withAccess(dioramaId, async (access) =>
          withContributors(access, await data.get(access, path)),
        ),
      query: async (dioramaId: string, query: Query, options?: QueryOptions) =>
        withAccess(dioramaId, async (access) =>
          withContributors(access, await data.query(access, query, options)),
        ),
      write: async (dioramaId: string, batch: WriteBatch) =>
        withAccess(dioramaId, async (access) => data.write(access, batch)),

      listPrivateAreas: async (dioramaId: string) => {
        const access = await getAllowed(dioramaId, "manage_page_data");
        if (access.outcome !== "allowed") return access;
        const areas = await data.listPrivateAreas(access);
        return {
          outcome: "listed" as const,
          areas: areas.filter(({ userId }) => userId !== principal.id),
        };
      },
      clearPrivateArea: async (dioramaId: string, userId: string) => {
        const access = await getAllowed(dioramaId, "manage_page_data");
        return access.outcome === "allowed" ? data.clearPrivateArea(access, userId) : access;
      },
    };
  };
};

export type DataService = ReturnType<ReturnType<typeof createDataService>>;
