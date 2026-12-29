import { pickedAnchorSchema } from "@diorama-server/protocol/anchors";
import type { PageCommentsNotification } from "@diorama-server/protocol/runtime";

import type { ComposerActions } from "./composer-actions.ts";
import { type CommentsElements, isOpen } from "./elements.ts";
import type { PageSender } from "./page-sender.ts";
import { groupAnnouncement } from "./picking-text.ts";
import {
  announcementAtom,
  type CommentsStore,
  markerPositionsAtom,
  mayCommentAtom,
  pageFileAtom,
  pickingAtom,
  targetRectAtom,
} from "./state.ts";

export const handlePageMessage = (
  message: PageCommentsNotification,
  {
    store,
    elements,
    composer,
    pageSender,
  }: {
    store: CommentsStore;
    elements: CommentsElements;
    composer: ComposerActions;
    pageSender: PageSender;
  },
) => {
  switch (message.method) {
    case "diorama/comments/picked": {
      const page = store.get(pageFileAtom);
      const picked = pickedAnchorSchema.safeParse(message.params.anchor);
      if (!picked.success || page === undefined || !store.get(mayCommentAtom)) {
        pageSender.setPicking(false);
        return;
      }
      // The page stopped picking itself, and keeps the picked target outlined.
      store.set(pickingAtom, false);
      store.set(announcementAtom, "");
      store.set(targetRectAtom, message.params.rect);
      composer.open({ ...picked.data, page });
      break;
    }
    case "diorama/comments/cancelled":
      pageSender.setPicking(false);
      break;
    case "diorama/comments/highlighted":
      store.set(announcementAtom, message.params.label);
      break;
    case "diorama/comments/grouped":
      store.set(announcementAtom, groupAnnouncement(message.params));
      break;
    case "diorama/comments/positions": {
      store.set(targetRectAtom, isOpen(elements.composer.current) ? message.params.target : null);
      const next = new Map(store.get(markerPositionsAtom));
      for (const { id, rect, wholeRect, approximate, found } of message.params.markers) {
        if (rect) next.set(id, { rect, wholeRect, approximate, found });
        else next.delete(id);
      }
      store.set(markerPositionsAtom, next);
      break;
    }
  }
};
