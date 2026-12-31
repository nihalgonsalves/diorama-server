import { ORPCError } from "@orpc/client";

type RefusalCode = "FORBIDDEN" | "NEEDS_BROWSER" | "NOT_FOUND" | "SPACE_NOT_USABLE";

export const hasErrorCode = (error: unknown, code: RefusalCode) =>
  error instanceof ORPCError && error.defined && error.code === code;

export const refusalReason = (error: Error | null) =>
  hasErrorCode(error, "FORBIDDEN") ? error?.message : undefined;
