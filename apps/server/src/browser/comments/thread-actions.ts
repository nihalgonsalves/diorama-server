import type { TypeId } from "@diorama-server/core/type-ids";

import { type CommentsElements, isOpen } from "./elements.ts";
import {
  type CommentsStore,
  currentThreadAtom,
  markerStatusAtom,
  openedFromMarkerAtom,
  openThreadIdAtom,
  threadsAtom,
  threadsOnPageAtom,
  unsentThreadIdAtom,
} from "./state.ts";
import { clearError, type ThreadWrite, type ThreadWrites } from "./writes.ts";

export const createThreadActions = ({
  store,
  elements: { threadPopover },
  threadWrites,
}: {
  store: CommentsStore;
  elements: CommentsElements;
  threadWrites: ThreadWrites;
}) => ({
  open: (id: TypeId<"cmt">) => {
    if (!store.get(threadsAtom).some((thread) => thread.id === id)) return;
    if (store.get(openThreadIdAtom) !== id) clearError(threadWrites);
    store.set(openThreadIdAtom, id);
    store.set(
      openedFromMarkerAtom,
      store.get(threadsOnPageAtom).some((thread) => thread.id === id) &&
        store.get(markerStatusAtom).has(id),
    );
    if (!isOpen(threadPopover.current)) threadPopover.current?.showPopover();
  },

  closed: () => {
    if (store.get(openThreadIdAtom) === store.get(unsentThreadIdAtom)) {
      store.set(unsentThreadIdAtom, undefined);
    }
    store.set(openThreadIdAtom, undefined);
    clearError(threadWrites);
  },

  closeIfGone: () => {
    if (isOpen(threadPopover.current) && store.get(currentThreadAtom) === undefined) {
      threadPopover.current?.hidePopover();
    }
  },

  write: (write: ThreadWrite) => {
    if (threadWrites.getCurrentResult().isPending) return;
    store.set(unsentThreadIdAtom, undefined);
    threadWrites.mutate(write).catch(() => undefined);
  },
});

export type ThreadActions = ReturnType<typeof createThreadActions>;
