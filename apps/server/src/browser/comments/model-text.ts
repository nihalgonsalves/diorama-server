import type { CommentList, Thread } from "../../shared/comments.ts";
import { authored, type ModelText, renderForModel } from "../../shared/untrusted.ts";

import { isUnresolved } from "./thread-text.ts";

const targetForModel = ({ anchor, anchor_authorship: authorship }: Thread) =>
  anchor === null ? "the whole page" : authored(anchor.label, authorship);

export const messageFor = (list: CommentList, thread: Thread) =>
  renderForModel([
    'I commented on the diorama "',
    authored(list.title, list.current_version),
    `" (diorama_id ${list.diorama_id}, version ${thread.version_number}), on `,
    targetForModel(thread),
    ":\n\n",
    authored(thread.body, thread),
    `\n\nReply in the thread with reply_to_comment (comment_id ${thread.id}). If the page should change, publish a new version and resolve the thread.`,
  ]);

export const contextSummary = (
  list: CommentList,
  openThread: Thread | undefined,
): ModelText[] | undefined => {
  const unresolved = list.threads.filter(isUnresolved);
  if (unresolved.length === 0) return undefined;
  const shown = 50;
  return [
    `${unresolved.length} unresolved comment threads on diorama ${list.diorama_id} (current version ${list.current_version.number}). Read them with list_comments.`,
    ...unresolved
      .slice(0, shown)
      .flatMap((thread) => [
        `\n- ${thread.id}: on `,
        targetForModel(thread),
        ` (version ${thread.version_number}, ${thread.replies.length} replies)`,
      ]),
    ...(unresolved.length > shown ? [`\n- and ${unresolved.length - shown} more`] : []),
    ...(openThread ? [`\nThe user has thread ${openThread.id} open.`] : []),
  ];
};
