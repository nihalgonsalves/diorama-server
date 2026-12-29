import { type Atom, useAtomValue } from "jotai";
import { createContext, use } from "react";

import type { Comments } from "./comments.ts";

export const CommentsContext = createContext<Comments | undefined>(undefined);

export const useComments = () => {
  const comments = use(CommentsContext);
  if (!comments) throw new Error("Comments components need a CommentsContext");
  return comments;
};

/** Reads from the comments' own store: the view's Jotai provider holds another. */
export const useCommentsValue = <Value>(from: Atom<Value>) =>
  useAtomValue(from, { store: useComments().store });
