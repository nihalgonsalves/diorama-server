import { returnPathParam } from "@diorama-server/core/content/content-hosts";
import { returnPathFrom } from "@diorama-server/protocol/shell";
import type { Context } from "hono";

export const withReturnPath = (c: Context, path: string) => {
  const returnPath = c.req.query(returnPathParam);
  if (returnPath === undefined) return path;
  return `${path}?${new URLSearchParams({ [returnPathParam]: returnPath }).toString()}`;
};

export const returnPathOf = (requestUrl: string) => returnPathFrom(new URL(requestUrl));
