import type { Anchor } from "@diorama-server/protocol/anchors";

import type { Thread } from "../../shared/comments.ts";

export const isUnresolved = (thread: Thread) => thread.resolved_at === null;

export const deletedComment = "Deleted comment";

export const withChangedNote = (text: string, changed: boolean | undefined) =>
  changed === true ? `${text} · changed since this comment` : text;

export const anchorTitle = (anchor: Anchor | null | undefined) => anchor?.label ?? "The whole page";
