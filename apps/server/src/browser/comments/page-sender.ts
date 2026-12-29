import type { ParentCommentsMessage } from "@diorama-server/protocol/runtime";

import { initialPageState, type ReadyPage } from "../page-state.ts";

import { pickingInstructions } from "./picking-text.ts";
import {
  announcementAtom,
  type CommentsStore,
  highlightToSendAtom,
  markersToSendAtom,
  pageChangedAtom,
  pickingAtom,
  readyPageAtom,
} from "./state.ts";

export type SendToPage = (message: ParentCommentsMessage) => void;

export const createPageSender = (store: CommentsStore) => {
  let send: SendToPage | undefined;

  const notify = (message: ParentCommentsMessage) => {
    if (store.get(readyPageAtom)) send?.(message);
  };

  const setPicking = (active: boolean, keyboard = false) => {
    store.set(pickingAtom, active);
    notify({ method: "diorama/comments/pick", params: { active, keyboard: active && keyboard } });
    store.set(announcementAtom, active ? pickingInstructions() : "");
  };

  let sent: { page: ReadyPage | undefined; markers: string } = { page: undefined, markers: "" };
  const sendMarkers = () => {
    const { page, threads } = store.get(markersToSendAtom);
    if (page?.file === undefined) return;
    const markers = threads.flatMap((thread) =>
      thread.anchor ? [{ id: thread.id, anchor: thread.anchor }] : [],
    );
    const serialized = JSON.stringify(markers);
    if (sent.page === page && sent.markers === serialized) return;
    sent = { page, markers: serialized };
    send?.({ method: "diorama/comments/markers", params: { markers } });
  };

  const sendHighlight = () => {
    const { page, id } = store.get(highlightToSendAtom);
    if (!page) return;
    send?.({ method: "diorama/comments/highlight", params: id === undefined ? null : { id } });
  };

  const connect = (sendToPage: SendToPage, signal: AbortSignal) => {
    send = sendToPage;
    sent = { page: undefined, markers: "" };
    store.set(pageChangedAtom, initialPageState);
    store.set(pickingAtom, false);
    const unsubscribe = [
      store.sub(markersToSendAtom, sendMarkers),
      store.sub(highlightToSendAtom, sendHighlight),
    ];
    signal.addEventListener("abort", () => {
      send = undefined;
      for (const stop of unsubscribe) stop();
    });
  };

  return { connect, notify, setPicking };
};

export type PageSender = ReturnType<typeof createPageSender>;
