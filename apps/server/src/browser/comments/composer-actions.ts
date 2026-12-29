import type { Anchor } from "@diorama-server/protocol/anchors";

import { type CommentsElements, isOpen } from "./elements.ts";
import { messageFor } from "./model-text.ts";
import type { PageSender } from "./page-sender.ts";
import {
  type CommentsStore,
  composerAnchorAtom,
  forwardAtom,
  listAtom,
  markersShownAtom,
  markerToFocusAtom,
  targetRectAtom,
  unsentThreadIdAtom,
  viewedVersionIdAtom,
} from "./state.ts";
import type { ThreadActions } from "./thread-actions.ts";
import { clearError, type ComposerWrites } from "./writes.ts";

export type SendToModel = (text: string) => Promise<"sent" | "refused">;

export const createComposerActions = ({
  store,
  elements,
  composerWrites,
  pageSender,
  threads,
  sendToModel,
}: {
  store: CommentsStore;
  elements: CommentsElements;
  composerWrites: ComposerWrites;
  pageSender: PageSender;
  threads: ThreadActions;
  sendToModel: SendToModel | undefined;
}) => {
  const saving = () => composerWrites.getCurrentResult().isPending;

  const close = () => {
    if (isOpen(elements.composer.current)) elements.composer.current?.hidePopover();
    elements.composer.current?.reset();
    clearError(composerWrites);
    store.set(forwardAtom, false);
    store.set(composerAnchorAtom, undefined);
    store.set(targetRectAtom, null);
    pageSender.setPicking(false);
  };

  const cancel = () => {
    if (saving()) return;
    close();
    elements.commentButton.current?.focus();
  };

  const open = (anchor: Anchor | undefined) => {
    if (saving()) return;
    clearError(composerWrites);
    store.set(markerToFocusAtom, undefined);
    store.set(composerAnchorAtom, anchor);
    if (isOpen(elements.threadPopover.current)) elements.threadPopover.current?.hidePopover();
    elements.composer.current?.showPopover();
    elements.composerText.current?.focus();
  };

  const save = () => {
    if (saving()) return;
    const body = elements.composerText.current?.value.trim() ?? "";
    if (body === "") return;
    const anchor = store.get(composerAnchorAtom);
    const forward = sendToModel !== undefined && store.get(forwardAtom);
    composerWrites
      .mutate({ version_id: store.get(viewedVersionIdAtom), body, anchor })
      .then(async (id) => {
        close();
        if (anchor && store.get(markersShownAtom)) store.set(markerToFocusAtom, id);
        else elements.listButton.current?.focus();
        const list = store.get(listAtom);
        const thread = list?.threads.find((candidate) => candidate.id === id);
        if (!forward || !list || !thread) return;
        const outcome = await sendToModel(messageFor(list, thread)).catch((error: unknown) => {
          console.error(error);
          return "refused" as const;
        });
        if (outcome === "sent") return;
        store.set(unsentThreadIdAtom, id);
        // The person may be writing in another one by now.
        if (!isOpen(elements.threadPopover.current) && !isOpen(elements.composer.current))
          threads.open(id);
      })
      .catch(() => undefined);
  };

  return { open, close, cancel, save, saving };
};

export type ComposerActions = ReturnType<typeof createComposerActions>;
