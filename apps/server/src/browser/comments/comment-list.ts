import type { TypeId } from "@diorama-server/core/type-ids";
import { ORPCError } from "@orpc/client";
import { type QueryClient, QueryObserver } from "@tanstack/react-query";

import type { CommentList } from "../../shared/comments.ts";
import type { ViewApi } from "../api-client.ts";

import { type CommentsStore, listResultAtom } from "./state.ts";

const hasEnded = (error: unknown) =>
  error instanceof ORPCError && (error.code === "NOT_FOUND" || error.code === "UNAUTHORIZED");

const liveListRetry = Temporal.Duration.from({ seconds: 5 });

/**
 * Every thread now and after each change, where the host can stream them: it fails with
 * `NOT_FOUND` once they can no longer be read, and `UNAUTHORIZED` once the session ends.
 */
export type LiveList = (signal: AbortSignal) => Promise<AsyncIterable<CommentList>>;

export const createCommentList = ({
  store,
  queryClient,
  api,
  dioramaId,
  liveList,
}: {
  store: CommentsStore;
  queryClient: QueryClient;
  api: ViewApi;
  dioramaId: TypeId<"dio">;
  liveList: LiveList | undefined;
}) => {
  // `connect` follows `liveList`, or reloads on focus, which also hears focus come back from the
  // page's frame.
  const listOptions = {
    ...api.comments.list.queryOptions({ input: { diorama_id: dioramaId } }),
    retry: false,
    refetchOnWindowFocus: false,
  };
  const refresh = async () => queryClient.query(listOptions);
  const reload = async () =>
    queryClient.invalidateQueries(
      { queryKey: listOptions.queryKey, exact: true },
      { throwOnError: true },
    );

  const followLiveList = async (follow: LiveList, signal: AbortSignal) => {
    const stopped = () => signal.aborted;
    while (!stopped()) {
      try {
        // oxlint-disable-next-line no-await-in-loop -- one stream at a time
        for await (const list of await follow(signal)) {
          queryClient.setQueryData(listOptions.queryKey, list);
        }
      } catch (error) {
        if (hasEnded(error)) return;
        if (!stopped()) console.error(error);
      }
      // oxlint-disable-next-line no-await-in-loop -- waits before reconnecting
      await new Promise((wake) => {
        setTimeout(wake, liveListRetry.total("milliseconds"));
      });
    }
  };

  const connect = (signal: AbortSignal) => {
    const observer = new QueryObserver(queryClient, listOptions);
    store.set(listResultAtom, observer.getCurrentResult());
    signal.addEventListener(
      "abort",
      observer.subscribe((result) => {
        store.set(listResultAtom, result);
      }),
    );
    if (liveList) {
      followLiveList(liveList, signal).catch(console.error);
      return;
    }
    addEventListener(
      "focus",
      () => {
        refresh().catch(console.error);
      },
      { signal },
    );
  };

  return { connect, refresh, reload };
};
