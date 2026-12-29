import type { ListLayout } from "../../shared/list-layout.ts";

import type { DioramaSummary } from "./state.ts";

export const pageSizes: Record<ListLayout, number> = { grid: 2, list: 5 };

export type ListPage = ReturnType<typeof listPageAt>;

export const listPageAt = (
  wantedStart: number,
  size: number,
  {
    pinned_dioramas: pinned = [],
    dioramas,
    next_cursor,
  }: {
    pinned_dioramas?: DioramaSummary[] | undefined;
    dioramas: DioramaSummary[];
    next_cursor?: string | undefined;
  },
) => {
  const pinnedIds = new Set(pinned.map(({ id }) => id));
  const listed = [...pinned, ...dioramas.filter(({ id }) => !pinnedIds.has(id))];
  const loaded = listed.length;
  const hasMore = next_cursor !== undefined;
  const lastPage = Math.max(0, Math.floor((loaded - 1) / size));
  const start = Math.min(Math.floor(wantedStart / size), lastPage) * size;
  const end = Math.min(start + size, loaded);
  return {
    dioramas: listed.slice(start, end),
    start,
    end,
    total: hasMore ? undefined : loaded,
    previous: start > 0 ? start - size : undefined,
    next: end < loaded || hasMore ? end : undefined,
    nextNeedsMore: hasMore && end + size > loaded,
  };
};
