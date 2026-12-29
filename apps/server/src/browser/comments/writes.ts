import type { TypeId } from "@diorama-server/core/type-ids";
import { MutationObserver, type QueryClient } from "@tanstack/react-query";
import { useCallback, useSyncExternalStore } from "react";
import type { z } from "zod";

import type { newCommentSchema } from "../../shared/comments.ts";
import type { ViewApi } from "../api-client.ts";
import { refusalReason } from "../refusal-reason.ts";

const failed = "That didn't work. Try again.";

/** Shown as it is, for failures after a write went through, which trying again would repeat. */
class AfterWriteError extends Error {}

export type ThreadWrite =
  | { kind: "reply"; threadId: TypeId<"cmt">; body: string; onSent: () => void }
  | { kind: "resolve"; threadId: TypeId<"cmt">; resolved: boolean }
  | { kind: "delete"; commentId: TypeId<"cmt"> };

const written = (write: ThreadWrite) => {
  if (write.kind === "reply") return "Your reply was sent";
  if (write.kind === "delete") return "The comment was deleted";
  return write.resolved ? "The thread was resolved" : "The thread was reopened";
};

export const createWrites = ({
  queryClient,
  api,
  dioramaId,
  reload,
  onCommentSaved,
}: {
  queryClient: QueryClient;
  api: ViewApi;
  dioramaId: TypeId<"dio">;
  reload: () => Promise<void>;
  onCommentSaved: () => void;
}) => {
  const add = async (comment: z.input<typeof newCommentSchema>) =>
    (await api.comments.add.call({ ...comment, diorama_id: dioramaId })).comment_id;

  const reloadAfter = async (write: string) => {
    try {
      await reload();
    } catch (error) {
      throw new AfterWriteError(`${write}, but the comments couldn't be reloaded.`, {
        cause: error,
      });
    }
  };

  const composerWrites = new MutationObserver(queryClient, {
    mutationFn: add,
    onSuccess: async () => {
      onCommentSaved();
      await reloadAfter("Your comment was saved");
    },
  });
  const threadWrites = new MutationObserver(queryClient, {
    mutationFn: async (write: ThreadWrite) => {
      if (write.kind === "reply") return add({ body: write.body, reply_to: write.threadId });
      if (write.kind === "delete") return api.comments.remove.call({ comment_id: write.commentId });
      return api.comments.resolve.call({ comment_id: write.threadId, resolved: write.resolved });
    },
    onSuccess: async (_, write) => {
      if (write.kind === "reply") write.onSent();
      await reloadAfter(written(write));
    },
  });
  return { composerWrites, threadWrites };
};

type Writes = ReturnType<typeof createWrites>;
export type ThreadWrites = Writes["threadWrites"];
export type ComposerWrites = Writes["composerWrites"];

/** A write still under way keeps its state, to show once it ends. */
export const clearError = (writes: ComposerWrites | ThreadWrites) => {
  if (!writes.getCurrentResult().isPending) writes.reset();
};

type WriteObserver<Write> = {
  subscribe: (changed: () => void) => () => void;
  getCurrentResult: () => {
    isPending: boolean;
    error: Error | null;
    variables: Write | undefined;
  };
};

/** Without a subscriber, an observer's result goes stale: read it where it's always mounted. */
export const useWriteState = <Write>(writes: WriteObserver<Write>) => {
  const subscribe = useCallback((changed: () => void) => writes.subscribe(changed), [writes]);
  const currentResult = () => writes.getCurrentResult();
  const { isPending, error, variables } = useSyncExternalStore(
    subscribe,
    currentResult,
    currentResult,
  );
  return {
    busy: isPending,
    pendingWrite: isPending ? variables : undefined,
    error:
      error === null
        ? undefined
        : error instanceof AfterWriteError
          ? error.message
          : (refusalReason(error) ?? failed),
  };
};
