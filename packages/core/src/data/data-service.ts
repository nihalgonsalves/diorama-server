import type { Query, WriteBatch } from "@diorama-server/protocol/data";

import { authorize, notFound } from "../auth/authorization.ts";
import type { Principal } from "../auth/principal.ts";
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
    };
  };
};

export type DataService = ReturnType<ReturnType<typeof createDataService>>;
