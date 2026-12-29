import { ORPCError } from "@orpc/client";

export const refusalReason = (error: Error | null) =>
  error instanceof ORPCError && error.defined && error.code === "FORBIDDEN"
    ? error.message
    : undefined;
