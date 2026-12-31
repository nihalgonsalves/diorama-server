import { ORPCError } from "@orpc/client";
import { type QueryFunction, type QueryKey, useQuery } from "@tanstack/react-query";
import { useEffect } from "react";

import { isUnauthorized } from "./api-client.ts";
import { offerSignIn } from "./session-ended.ts";

const reopenDelay = Temporal.Duration.from({ seconds: 5 });

const hasCode = (error: unknown, code: string) => error instanceof ORPCError && error.code === code;

const mayRecover = ({ state }: { state: { error: Error | null } }) =>
  !(isUnauthorized(state.error) || hasCode(state.error, "BAD_REQUEST"));

export const liveQueryRules = {
  retry: (_: number, error: Error) =>
    !(isUnauthorized(error) || hasCode(error, "BAD_REQUEST") || hasCode(error, "NOT_FOUND")),
  retryDelay: reopenDelay.total("milliseconds"),
  refetchOnWindowFocus: mayRecover,
  refetchOnReconnect: mayRecover,
  // A stream that ends without an error counts as a finished query, which nothing would retry.
  refetchInterval: ({ state }: { state: { status: string } }) =>
    state.status === "error" ? (false as const) : reopenDelay.total("milliseconds"),
};

export type Rendered<T> = { data: T; at: string };

export const useLiveQuery = <T>(
  { queryKey, queryFn }: { queryKey: QueryKey; queryFn: QueryFunction<T> },
  rendered?: Rendered<T>,
) => {
  const { data, dataUpdatedAt, error } = useQuery({
    ...liveQueryRules,
    // Each render has its own query, so that data cached on an earlier visit can't hide a newer render.
    queryKey: [...queryKey, { renderedAt: rendered?.at }],
    queryFn,
    // Never fresh, even where this browser's clock is behind the server's.
    ...(rendered ? { initialData: () => rendered.data, initialDataUpdatedAt: 0 } : { gcTime: 0 }),
  });
  useEffect(() => {
    if (isUnauthorized(error)) offerSignIn();
  }, [error]);
  const renderedAt = rendered ? Temporal.Instant.from(rendered.at).epochMilliseconds : 0;
  return {
    data,
    error,
    now: Temporal.Instant.fromEpochMilliseconds(Math.max(renderedAt, dataUpdatedAt)),
  };
};
