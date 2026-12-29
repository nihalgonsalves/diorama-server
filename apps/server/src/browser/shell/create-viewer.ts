import type { QueryClient } from "@tanstack/react-query";
import { atom, createStore } from "jotai";

import type { ShellConfig } from "../../shared/shell.ts";
import { apiClient, orpc } from "../api-client.ts";
import { createComments } from "../comments/comments.ts";
import type { Toggled } from "../diorama-menu/app-diorama-menu.tsx";
import type { PageFraming } from "../framing.ts";
import type { PageState } from "../page-state.ts";

export const titleAtom = atom("");
export const statusAtom = atom<string | undefined>(undefined);
export const shownPageAtom = atom<PageState | undefined>(undefined);
export const toggledAtom = atom<{ since: ShellConfig; change: Toggled } | undefined>(undefined);
export const showingHistoryAtom = atom(false);

export const createViewer = (config: ShellConfig, queryClient: QueryClient) => {
  const store = createStore();
  store.set(titleAtom, config.title);
  let framing: PageFraming | undefined;
  return {
    store,
    startPath: config.path,
    comments: createComments({
      queryClient,
      api: orpc,
      dioramaId: config.dioramaId,
      liveList: async (signal) =>
        apiClient.comments.watch({ diorama_id: config.dioramaId }, { signal }),
      versionId: config.versionId,
      roleUntilListed: config.role,
    }),
    setFraming: (connected: PageFraming) => {
      framing = connected;
    },
    showEntryPage: () => {
      framing?.showEntryPage();
    },
    showHistory: () => {
      store.set(showingHistoryAtom, true);
    },
    toggle: (since: ShellConfig, change: Toggled) => {
      store.set(toggledAtom, (earlier) => ({
        since,
        change: { ...(earlier?.since === since && earlier.change), ...change },
      }));
    },
  };
};

export type Viewer = ReturnType<typeof createViewer>;
