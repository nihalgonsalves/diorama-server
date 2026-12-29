import { createRef } from "react";

export const createElements = () => ({
  composer: createRef<HTMLFormElement>(),
  composerText: createRef<HTMLTextAreaElement>(),
  commentButton: createRef<HTMLButtonElement>(),
  threadPopover: createRef<HTMLDialogElement>(),
  listPopover: createRef<HTMLDialogElement>(),
  listButton: createRef<HTMLButtonElement>(),
});

export type CommentsElements = ReturnType<typeof createElements>;

export const isOpen = (popover: HTMLElement | null) => popover?.matches(":popover-open") === true;

/** Only one comments UI is mounted at a time. */
export const listPopoverId = "comments-list";
