import {
  arrowKeyMoves,
  releasesGroupModifier,
  withGroupModifier,
} from "@diorama-server/protocol/runtime";

import type { ComposerActions } from "./composer-actions.ts";
import { type CommentsElements, isOpen } from "./elements.ts";
import type { PageSender } from "./page-sender.ts";
import { type CommentsStore, pickingAtom } from "./state.ts";

export const listenForPickingKeys = ({
  store,
  elements,
  composer,
  pageSender,
  signal,
}: {
  store: CommentsStore;
  elements: CommentsElements;
  composer: ComposerActions;
  pageSender: PageSender;
  signal: AbortSignal;
}) => {
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape") {
        if (isOpen(elements.composer.current)) composer.cancel();
        else if (store.get(pickingAtom)) pageSender.setPicking(false);
        return;
      }
      const to = arrowKeyMoves[event.key];
      const adding =
        event.key === "Enter" && withGroupModifier(event) && !event.altKey && !event.shiftKey;
      const modified = event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
      const passedOn = to !== undefined || event.key === "Enter";
      if (!passedOn || !store.get(pickingAtom)) return;
      if (document.activeElement !== elements.commentButton.current) return;
      if (modified && !adding) {
        // Held from adding to a group: kept from the toolbar, which would move focus away.
        if (to !== undefined) {
          event.preventDefault();
          event.stopPropagation();
        }
        return;
      }
      // Before the toolbar's own arrow keys, and Enter's click on the button.
      event.preventDefault();
      event.stopPropagation();
      pageSender.notify(
        to === undefined
          ? {
              method: "diorama/comments/choose",
              params: { choice: adding ? "toggle" : "finish" },
            }
          : { method: "diorama/comments/move", params: { to } },
      );
    },
    { capture: true, signal },
  );
  // The page clears its group on its own blur; this covers focus that never left the parent.
  addEventListener(
    "blur",
    () => {
      setTimeout(() => {
        if (!document.hasFocus() && store.get(pickingAtom)) {
          pageSender.notify({ method: "diorama/comments/choose", params: { choice: "clear" } });
        }
      });
    },
    { signal },
  );
  // Whichever document has focus hears the modifier let go.
  document.addEventListener(
    "keyup",
    (event) => {
      if (releasesGroupModifier(event) && store.get(pickingAtom)) {
        pageSender.notify({ method: "diorama/comments/choose", params: { choice: "release" } });
      }
    },
    { signal },
  );
};
