import { structuredLogger } from "@hono/structured-logger";
import { type Logger, type LogLevel, withContext } from "@logtape/logtape";
import type { Context, Env, ErrorHandler, MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";

import { mostSpecificRoute } from "./most-specific-route.ts";

const levelOf = (status: number, successLevel: LogLevel): LogLevel => {
  if (status >= 500) return "error";
  return status >= 400 ? "info" : successLevel;
};

/** Logs the route, not the path: paths have file names, and queries have sign-in tokens. */
export const logRequests = ({
  logger,
  successLevelOf,
}: {
  logger: Logger;
  successLevelOf: (route: string) => LogLevel;
}): MiddlewareHandler<Env> => {
  const logAnswer = (c: Context, elapsedMs: number) => {
    const { error } = c;
    const { status } = c.res;
    const route = mostSpecificRoute(c);
    logger[levelOf(status, successLevelOf(route))]("Request answered", {
      method: c.req.method,
      route,
      status,
      durationMs: Math.round(elapsedMs),
      ...(status >= 500 && error && { error }),
    });
  };
  const logAnswers = structuredLogger<Env, Logger>({
    createLogger: () => logger,
    onResponse: (_logger, c, elapsedMs) => {
      logAnswer(c, elapsedMs);
    },
    onError: (_logger, _error, c, elapsedMs) => {
      logAnswer(c, elapsedMs);
    },
  });
  return async (c, next) =>
    withContext({ requestId: crypto.randomUUID() }, async () => logAnswers(c, next));
};

const clientClosedRequestStatus = 499;

const isAbortReason = (error: Error, { aborted, reason }: AbortSignal) =>
  // Hono wraps thrown values that aren't errors, such as the Node server's abort reason.
  aborted && (error === reason || error.cause === reason);

export const answerFailureWithoutLogging: ErrorHandler = (error, c) => {
  if (isAbortReason(error, c.req.raw.signal)) {
    return new Response(null, { status: clientClosedRequestStatus });
  }
  if (error instanceof HTTPException) {
    const response = error.getResponse();
    return c.newResponse(response.body, response);
  }
  return c.text("Internal Server Error", 500);
};
