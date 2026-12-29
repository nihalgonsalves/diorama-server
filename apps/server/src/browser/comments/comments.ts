import type { Role } from "@diorama-server/core/auth/roles";
import type { TypeId } from "@diorama-server/core/type-ids";
import type { PageCommentsNotification } from "@diorama-server/protocol/runtime";
import type { QueryClient } from "@tanstack/react-query";
import { createStore } from "jotai";

import type { CommentList, Thread } from "../../shared/comments.ts";
import type { ViewApi } from "../api-client.ts";
import type { PageState } from "../page-state.ts";

import { createCommentList, type LiveList } from "./comment-list.ts";
import { createComposerActions, type SendToModel } from "./composer-actions.ts";
import { createElements } from "./elements.ts";
import { handlePageMessage } from "./page-messages.ts";
import { createPageSender, type SendToPage } from "./page-sender.ts";
import { listenForPickingKeys } from "./picking-keys.ts";
import {
  currentThreadAtom,
  pageChangedAtom,
  pickingAtom,
  pinnedVersionIdAtom,
  reportedAtom,
  roleUntilListedAtom,
} from "./state.ts";
import { createThreadActions } from "./thread-actions.ts";
import { createWrites } from "./writes.ts";

type CommentsOptions = {
  queryClient: QueryClient;
  api: ViewApi;
  dioramaId: TypeId<"dio">;
  versionId: TypeId<"ver"> | undefined;
  roleUntilListed: Role;
  liveList?: LiveList | undefined;
  sendToModel?: SendToModel | undefined;
  onListChanged?: (list: CommentList, openThread: Thread | undefined) => void;
};

export const createComments = ({
  queryClient,
  api,
  dioramaId,
  versionId,
  roleUntilListed,
  liveList,
  sendToModel,
  onListChanged,
}: CommentsOptions) => {
  const store = createStore();
  store.set(roleUntilListedAtom, roleUntilListed);
  store.set(pinnedVersionIdAtom, versionId);
  const elements = createElements();
  const pageSender = createPageSender(store);
  const list = createCommentList({ store, queryClient, api, dioramaId, liveList });
  const { composerWrites, threadWrites } = createWrites({
    queryClient,
    api,
    dioramaId,
    reload: list.reload,
    onCommentSaved: () => {
      elements.composer.current?.reset();
    },
  });
  const threads = createThreadActions({ store, elements, threadWrites });
  const composer = createComposerActions({
    store,
    elements,
    composerWrites,
    pageSender,
    threads,
    sendToModel,
  });

  return {
    store,
    elements,
    pageSender,
    composer,
    composerWrites,
    threads,
    threadWrites,
    canSendToModel: sendToModel !== undefined,
    refresh: list.refresh,
    connect: (sendToPage: SendToPage, signal: AbortSignal) => {
      pageSender.connect(sendToPage, signal);
      list.connect(signal);
      signal.addEventListener("abort", store.sub(currentThreadAtom, threads.closeIfGone));
      signal.addEventListener(
        "abort",
        store.sub(reportedAtom, () => {
          const reported = store.get(reportedAtom);
          if (reported.list) onListChanged?.(reported.list, reported.openThread);
        }),
      );
      listenForPickingKeys({ store, elements, composer, pageSender, signal });
    },
    pageChanged: (page: PageState) => {
      store.set(pageChangedAtom, page);
      if (store.get(pickingAtom)) pageSender.setPicking(false);
    },
    handle: (message: PageCommentsNotification) => {
      handlePageMessage(message, { store, elements, composer, pageSender });
    },
  };
};

export type Comments = ReturnType<typeof createComments>;
