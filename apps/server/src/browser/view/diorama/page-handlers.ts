import type { TypeId } from "@diorama-server/core/type-ids";
import type { QueryClient } from "@tanstack/react-query";
import type { createStore } from "jotai";

import { authored, unknownAuthor } from "../../../shared/untrusted.ts";
import { type PageState, subpageOf } from "../../page-state.ts";
import type { RuntimeHandlers } from "../../runtime-host.ts";
import { app, openHostLink, sendHostMessage, viewApi } from "../app.ts";
import { sendPageMessage } from "../held-message.ts";
import {
  leavePage,
  shownPageSummary,
  updatePageContext,
  updateShownPageContext,
} from "../model-context.ts";
import { createAuthorshipCheck } from "../page-authorship.ts";
import { hostCapabilitiesAtom } from "../state.ts";

import { versionsQuery } from "./versions-query.ts";

const versionsListGapMs = 2_000;
const versionsListRetries = 3;

const createVersionsRefresh = (
  id: TypeId<"dio">,
  queryClient: QueryClient,
  signal: AbortSignal,
) => {
  let listing: ReturnType<typeof setTimeout> | undefined;
  let listedAt = -Infinity;
  signal.addEventListener("abort", () => {
    clearTimeout(listing);
  });
  return (currentId: TypeId<"ver">) => {
    const query = versionsQuery(id);
    if (queryClient.getQueryData(query.queryKey)?.versions[0]?.id === currentId) return;
    // The page sends `currentId`, and its scripts could send it in a loop.
    if (listing !== undefined) return;
    const wait = Math.max(0, listedAt + versionsListGapMs - performance.now());
    listing = setTimeout(() => {
      listing = undefined;
      listedAt = performance.now();
      queryClient.query({ ...query, retry: versionsListRetries }).catch(console.error);
    }, wait);
  };
};

export type PageEvents = {
  pageShown: (page: PageState) => void;
  hashChanged: (hash: string) => void;
  heightChanged: (height: number | "default") => void;
  revealed: () => void;
};

export const createPageHandlers = ({
  id,
  store,
  queryClient,
  events,
  signal,
}: {
  id: TypeId<"dio">;
  store: ReturnType<typeof createStore>;
  queryClient: QueryClient;
  events: PageEvents;
  signal: AbortSignal;
}): Omit<RuntimeHandlers, "comments"> => {
  const capabilities = store.get(hostCapabilitiesAtom);
  const checkAuthorship = createAuthorshipCheck(async () =>
    viewApi.dioramas.pageAuthorship.call({ diorama_id: id }),
  );
  // A page gets the host's theme as it initializes, in its head: wait for its body too.
  let initialized = false;
  let parsed = false;
  let pagesLeft = 0;
  let latestPage: PageState | undefined;
  const authorshipUnlessPageLeft = async () => {
    const leftBefore = pagesLeft;
    const pageAuthorship = await checkAuthorship();
    return signal.aborted || pagesLeft !== leftBefore ? undefined : pageAuthorship;
  };
  const summariseShownPage = async (page: PageState) => {
    const saysItsPath = subpageOf(page)?.path !== undefined;
    const pathAuthorship = saysItsPath ? await checkAuthorship() : unknownAuthor;
    if (signal.aborted || page !== latestPage) return;
    await updateShownPageContext(shownPageSummary(page, pathAuthorship));
  };
  return {
    openLink: capabilities?.openLinks ? openHostLink : undefined,
    message: capabilities?.message?.text
      ? async (content) =>
          sendPageMessage(
            store,
            {
              content,
              ...(await checkAuthorship()),
              send: async () => sendHostMessage(content),
            },
            signal,
          )
      : undefined,
    updateModelContext: capabilities?.updateModelContext?.text
      ? async (content) => {
          const contextAuthorship = await authorshipUnlessPageLeft();
          if (!contextAuthorship) return;
          const text = content.map((block) => block.text).join("\n");
          await updatePageContext([authored(text, contextAuthorship)]);
        }
      : undefined,
    downloadFile: capabilities?.downloadFile
      ? async (contents) => app.downloadFile({ contents })
      : undefined,
    sizeChanged: ({ height }) => {
      events.heightChanged(height);
    },
    initialized: () => {
      initialized = true;
      if (parsed) events.revealed();
    },
    pageChanged: (page) => {
      latestPage = page;
      if (page.status === "between") {
        pagesLeft += 1;
        leavePage();
        return;
      }
      events.pageShown(page);
      summariseShownPage(page).catch(console.error);
      if (page.status === "without-runtime") {
        events.heightChanged("default");
        return;
      }
      parsed = true;
      if (initialized) events.revealed();
    },
    hashChanged: events.hashChanged,
    currentVersion: createVersionsRefresh(id, queryClient, signal),
  };
};
