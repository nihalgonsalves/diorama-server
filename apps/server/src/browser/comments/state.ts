import { roleAllows } from "@diorama-server/core/auth/diorama-actions";
import type { Role } from "@diorama-server/core/auth/roles";
import type { TypeId } from "@diorama-server/core/type-ids";
import type { Anchor } from "@diorama-server/protocol/anchors";
import { maxMarkers, type Rect } from "@diorama-server/protocol/runtime";
import type { QueryObserverResult } from "@tanstack/react-query";
import { atom, type createStore } from "jotai";
import { selectAtom } from "jotai/utils";

import type { CommentList, Thread } from "../../shared/comments.ts";
import type { PageState, ReadyPage } from "../page-state.ts";

import { isUnresolved } from "./thread-text.ts";

export type CommentsStore = ReturnType<typeof createStore>;

export const listResultAtom = atom<
  Pick<QueryObserverResult<CommentList>, "data" | "isError" | "errorUpdateCount"> | undefined
>(undefined);
export const listAtom = atom((get) => get(listResultAtom)?.data);
export const listStatusAtom = atom((get) => {
  const result = get(listResultAtom);
  if (result?.data) return "loaded";
  if (result?.isError === true) return "failed";
  return result !== undefined && result.errorUpdateCount > 0 ? "retrying" : "loading";
});

export const roleUntilListedAtom = atom<Role>("viewer");
export const roleAtom = atom((get) => get(listAtom)?.role ?? get(roleUntilListedAtom));
export const mayCommentAtom = atom((get) => roleAllows(get(roleAtom), "comment"));

export const pinnedVersionIdAtom = atom<TypeId<"ver"> | undefined>(undefined);
export const viewedVersionIdAtom = atom(
  (get) => get(pinnedVersionIdAtom) ?? get(listAtom)?.current_version.id,
);

/** Changes with each page load, even of the same file. */
export const readyPageAtom = atom<ReadyPage | undefined>(undefined);
export const pageFileAtom = atom((get) => get(readyPageAtom)?.file);
export const pickingAtom = atom(false);
export const composerAnchorAtom = atom<Anchor | undefined>(undefined);
export const targetRectAtom = atom<Rect | null>(null);
export const openThreadIdAtom = atom<string | undefined>(undefined);
export const openedFromMarkerAtom = atom(false);
export const showResolvedAtom = atom(false);
export const markersShownAtom = atom(true);
export const announcementAtom = atom("");
export const forwardAtom = atom(false);
export const markerToFocusAtom = atom<string | undefined>(undefined);
export const unsentThreadIdAtom = atom<string | undefined>(undefined);
type MarkerStatus = { approximate: boolean; found?: number | undefined };
type MarkerPosition = MarkerStatus & { rect: Rect; wholeRect?: Rect | undefined };
export const markerPositionsAtom = atom<ReadonlyMap<string, MarkerPosition>>(new Map());
/** Found markers, each saying whether it was found only approximately. Changes less often than `markerPositionsAtom`. */
export const markerStatusAtom = selectAtom(
  markerPositionsAtom,
  (positions): ReadonlyMap<string, MarkerStatus> =>
    new Map([...positions].map(([id, { approximate, found }]) => [id, { approximate, found }])),
  (a, b) =>
    a.size === b.size &&
    [...a].every(([id, status]) => {
      const other = b.get(id);
      return other?.approximate === status.approximate && other.found === status.found;
    }),
);
export const hoveredThreadIdAtom = atom<string | undefined>(undefined);

export const threadsAtom = atom((get) => get(listAtom)?.threads ?? []);
export const unresolvedAtom = atom((get) => get(threadsAtom).filter(isUnresolved));
export const threadsOnPageAtom = atom((get) => {
  const pageFile = get(pageFileAtom);
  return get(unresolvedAtom).filter((thread) => thread.anchor?.page === pageFile);
});
export const numberOfAtom = atom((get) => {
  const numbers = new Map(get(threadsAtom).map((thread, index) => [thread.id, index + 1]));
  return (thread: Thread) => numbers.get(thread.id) ?? 0;
});
export const shownThreadsAtom = atom((get) =>
  get(showResolvedAtom) ? get(threadsAtom) : get(unresolvedAtom),
);
export const openMarkerIdAtom = atom((get) =>
  get(openedFromMarkerAtom) ? get(openThreadIdAtom) : undefined,
);
export const currentThreadAtom = atom((get) => {
  const id = get(openThreadIdAtom);
  return get(threadsAtom).find((thread) => thread.id === id);
});

export const reportedAtom = atom((get) => ({
  list: get(listAtom),
  openThread: get(currentThreadAtom),
}));
/** Changes only when what's sent does, so the page hears it once per page load. */
export const highlightToSendAtom = selectAtom(
  atom((get) => {
    const id = get(hoveredThreadIdAtom) ?? get(openThreadIdAtom);
    return {
      page: get(readyPageAtom),
      id: get(threadsOnPageAtom).some((thread) => thread.id === id) ? id : undefined,
    };
  }),
  (value) => value,
  (a, b) => a.page === b.page && a.id === b.id,
);
export const markedThreadsAtom = atom((get) => {
  const threads = get(threadsOnPageAtom);
  if (threads.length <= maxMarkers) return threads;
  const openId = get(openThreadIdAtom);
  const newest = threads.slice(-maxMarkers);
  const open = threads.find(({ id }) => id === openId);
  return open === undefined || newest.includes(open) ? newest : [open, ...newest.slice(1)];
});
export const markersToSendAtom = atom((get) => ({
  page: get(readyPageAtom),
  threads: get(markedThreadsAtom),
}));

/** One write, so that markers are sent once, for the new page; a page that's left gets none. */
export const pageChangedAtom = atom(null, (_, set, page: PageState) => {
  set(readyPageAtom, page.status === "ready" ? page : undefined);
  set(markerPositionsAtom, new Map());
  set(targetRectAtom, null);
  set(openedFromMarkerAtom, false);
});
