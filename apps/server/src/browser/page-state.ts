import { dioramaPathOf, entryFile } from "@diorama-server/core/dioramas/diorama-paths";

import type { Subpage } from "../shared/breadcrumb.tsx";

export type ReadyPage = {
  status: "ready";
  id: string | undefined;
  path: string;
  file: string | undefined;
};

export type PageState = { status: "between" } | ReadyPage | { status: "without-runtime" };

export type PageEvent =
  | { type: "ready"; id: string | undefined; path: string }
  | { type: "hide"; id: string | undefined }
  | { type: "settled" };

export const initialPageState: PageState = { status: "between" };

/**
 * A page's messages keep their order, but a frame's `load` can arrive before or after them: a page's
 * `ready` after its own `load`, or the hide of the page it replaced after it.
 */
export const nextPageState = (page: PageState, event: PageEvent): PageState => {
  if (event.type === "ready") {
    return { status: "ready", id: event.id, path: event.path, file: dioramaPathOf(event.path) };
  }
  if (event.type === "settled") {
    return page.status === "between" ? { status: "without-runtime" } : page;
  }
  if (page.status !== "ready") return page;
  // Pages from before ids say nothing about which page they are.
  if (page.id !== undefined && event.id !== undefined && page.id !== event.id) return page;
  return { status: "between" };
};

export const subpageOf = (page: PageState | undefined): Subpage | undefined => {
  if (page?.status === "without-runtime") return { path: undefined };
  if (page?.status === "ready" && page.file !== entryFile) return { path: page.path };
  return undefined;
};

/** The path for links to the page shown. Pages that don't say which they are get the entry page. */
export const keptPathOf = (page: PageState) =>
  page.status === "ready" && page.path !== "/" ? page.path : undefined;
