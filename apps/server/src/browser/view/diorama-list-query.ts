import { infiniteQueryOptions, type QueryClient, queryOptions } from "@tanstack/react-query";
import type { z } from "zod";

import {
  type listDioramasInputSchema,
  listDioramasOutputSchema,
} from "../../shared/diorama-tools.ts";
import { linkedSpaceListSchema } from "../../shared/moving.ts";

import { app, callTool } from "./app.ts";
import type { DioramaList, ViewSearch } from "./state.ts";

type PageArgs = Pick<
  z.input<typeof listDioramasInputSchema>,
  "query" | "cursor" | "scope" | "space_id" | "archived"
>;

const firstPage = ({ query, scope, space, archived }: ViewSearch): PageArgs => ({
  ...(query === undefined ? {} : { query }),
  ...(space ? { space_id: space.id } : { scope }),
  ...(archived ? { archived } : {}),
});

export const searchOf = (listed: DioramaList): ViewSearch => ({
  query: listed.query,
  scope: listed.scope ?? "direct",
  space: listed.space,
  archived: listed.archived ?? false,
});

const joinPages = ({ pages }: { pages: DioramaList[] }): DioramaList => {
  const [first] = pages;
  const next_cursor = pages.at(-1)?.next_cursor;
  return {
    ...(first?.query === undefined ? {} : { query: first.query }),
    ...(first?.scope === undefined ? {} : { scope: first.scope }),
    ...(first?.space === undefined ? {} : { space: first.space }),
    org_kind: first?.org_kind ?? "team",
    ...(first?.archived === undefined ? {} : { archived: first.archived }),
    dioramas: pages.flatMap((page) => page.dioramas),
    ...(first?.pinned_dioramas === undefined ? {} : { pinned_dioramas: first.pinned_dioramas }),
    ...(next_cursor === undefined ? {} : { next_cursor }),
    ...(first?.list_url === undefined ? {} : { list_url: first.list_url }),
  };
};

/** Hosts may ask the person before each call, so a refusal must not bring the question back. */
const mayRefreshItself = ({ state }: { state: { status: string } }) =>
  state.status !== "error" && app.getHostCapabilities()?.serverTools !== undefined;

const refreshGap = Temporal.Duration.from({ seconds: 20 });

const listKey = ["list_dioramas"] as const;
const spacesKey = ["list_spaces"] as const;

export const dioramaListOptions = (search: ViewSearch) =>
  infiniteQueryOptions({
    queryKey: [...listKey, search.query, search.scope, search.space?.id, search.archived],
    queryFn: async ({ pageParam }) =>
      listDioramasOutputSchema.parse(await callTool("list_dioramas", pageParam)),
    initialPageParam: firstPage(search),
    getNextPageParam: ({ next_cursor }): PageArgs | undefined =>
      next_cursor === undefined ? undefined : { cursor: next_cursor },
    staleTime: refreshGap.total("milliseconds"),
    retry: false,
    refetchOnWindowFocus: mayRefreshItself,
    refetchOnReconnect: mayRefreshItself,
    select: joinPages,
  });

export const spaceListOptions = queryOptions({
  queryKey: spacesKey,
  queryFn: async () => linkedSpaceListSchema.parse(await callTool("list_spaces", {})),
  retry: false,
  refetchOnWindowFocus: mayRefreshItself,
  refetchOnReconnect: mayRefreshItself,
});

export const refreshWhileShown = {
  refetchInterval: (query: Parameters<typeof mayRefreshItself>[0]) =>
    mayRefreshItself(query) ? refreshGap.total("milliseconds") : (false as const),
};

export const refreshStaleList = async (client: QueryClient) =>
  client.refetchQueries({
    queryKey: listKey,
    type: "active",
    stale: true,
    predicate: mayRefreshItself,
  });

export const seedDioramaList = (client: QueryClient, listed: DioramaList) => {
  const search = searchOf(listed);
  client.setQueryData(dioramaListOptions(search).queryKey, {
    pages: [listed],
    pageParams: [firstPage(search)],
  });
};

export const cachedDioramaList = (client: QueryClient, search: ViewSearch) => {
  const data = client.getQueryData(dioramaListOptions(search).queryKey);
  return data && joinPages(data);
};

/** Inactive lists too, so that going back to one doesn't show the old list first. */
export const reloadDioramaLists = async (client: QueryClient) =>
  Promise.all(
    [listKey, spacesKey].map(async (queryKey) =>
      client.invalidateQueries({ queryKey, refetchType: "all" }),
    ),
  );
