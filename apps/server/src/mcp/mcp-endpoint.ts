import { createConcurrencyLimiter, createConcurrencyQueue } from "@diorama-server/core/concurrency";
import { dioramaLimits } from "@diorama-server/core/dioramas/diorama-limits";
import { holdUntilSent } from "@diorama-server/core/hold-until-sent";
import { jsonCodec } from "@diorama-server/core/json-codec";
import {
  type AuthInfo,
  type McpHttpHandler,
  ProtocolErrorCode,
  type requireBearerAuth,
} from "@modelcontextprotocol/server";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { defineMiddleware } from "hono/handler";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { z } from "zod";

import { eventErrorCodes } from "../shared/comment-events.ts";

import { authFrom } from "./server.ts";

// Room for JSON escaping. The service rejects documents over the limit.
const maxBodyBytes = 2 * dioramaLimits.maxVersionBytes;
const maxRequestIdLength = 256;

const maxOpenRequestsPerPerson = 100;
const maxRunningRequestsPerPerson = 10;
const maxOpenStreamsPerPerson = 50;
/** A stream keeps its request in memory while it is open. */
const maxStreamRequestLength = 64 * 1024;

const serverErrorCode = -32_000;

const bodyJson = jsonCodec(z.unknown());

const overlongIdSchema = z.object({ id: z.string().min(maxRequestIdLength + 1) });

const streamRequestSchema = z.object({
  method: z.enum(["events/stream", "subscriptions/listen"]),
});

const refuse = (c: Context, status: ContentfulStatusCode, code: number, message: string) =>
  c.json({ jsonrpc: "2.0", error: { code, message }, id: null }, status);

type McpEnv = { Variables: { authInfo: AuthInfo; personId: string } };

export const createMcpEndpoint = ({
  requireAuth,
  handler,
}: {
  requireAuth: ReturnType<typeof requireBearerAuth>;
  handler: McpHttpHandler;
}) => {
  const app = new Hono<McpEnv>();
  const openRequests = createConcurrencyLimiter(maxOpenRequestsPerPerson);
  const runningRequests = createConcurrencyQueue(maxRunningRequestsPerPerson);
  const openStreams = createConcurrencyLimiter(maxOpenStreamsPerPerson);

  const limitRequests = defineMiddleware<McpEnv>(async (c, next) => {
    const { personId } = c.var;
    const { signal } = c.req.raw;
    await using holding = new AsyncDisposableStack();
    const slot = holding.use(await openRequests.acquire(personId));
    if (slot.outcome === "at-capacity") {
      return refuse(c, 429, serverErrorCode, "Too many open requests: try again");
    }
    await runningRequests.run(personId, next, signal);
    c.res = holdUntilSent(c.res, holding.move(), signal);
    return undefined;
  });

  app.use(
    "/mcp",
    cors({
      origin: "*",
      exposeHeaders: ["WWW-Authenticate", "Mcp-Session-Id", "Mcp-Protocol-Version"],
    }),
    async (c, next) => {
      const authInfo = await requireAuth(c.req.raw);
      if (authInfo instanceof Response) return authInfo;
      c.set("authInfo", authInfo);
      c.set("personId", authFrom(authInfo).principal.id);
      return next();
    },
  );
  app.post(
    "/mcp",
    limitRequests,
    bodyLimit({
      maxSize: maxBodyBytes,
      onError: (c) =>
        refuse(
          c,
          413,
          serverErrorCode,
          `Payload Too Large: Request body must not exceed ${maxBodyBytes} bytes`,
        ),
    }),
    async (c) => {
      const text = await c.req.text();
      // Checked again, because access can end during the wait for a turn or a slow body.
      const authInfo = await requireAuth(c.req.raw);
      if (authInfo instanceof Response) return authInfo;
      const body = bodyJson.safeParse(text);
      if (!body.success) {
        return refuse(c, 400, ProtocolErrorCode.ParseError, "The request body is not valid JSON");
      }
      if (Array.isArray(body.data)) {
        return refuse(
          c,
          400,
          ProtocolErrorCode.InvalidRequest,
          "Send one message in each request: batches are not supported",
        );
      }
      if (overlongIdSchema.safeParse(body.data).success) {
        return refuse(
          c,
          400,
          ProtocolErrorCode.InvalidRequest,
          `A request id may have at most ${maxRequestIdLength} characters`,
        );
      }
      const options = { authInfo, parsedBody: body.data };
      if (streamRequestSchema.safeParse(body.data).success) {
        if (text.length > maxStreamRequestLength) {
          return refuse(
            c,
            413,
            serverErrorCode,
            `A request for a stream may have at most ${maxStreamRequestLength} characters`,
          );
        }
        await using holding = new AsyncDisposableStack();
        const slot = holding.use(await openStreams.acquire(c.var.personId));
        if (slot.outcome === "at-capacity") {
          return refuse(c, 429, eventErrorCodes.resourceExhausted, "Too many open streams");
        }
        const response = await handler.fetch(c.req.raw, options);
        return holdUntilSent(response, holding.move(), c.req.raw.signal);
      }
      // A tool runs on after its client leaves, so its request counts until the tool is done.
      const response = await handler.fetch(
        new Request(c.req.url, { method: "POST", headers: c.req.raw.headers }),
        options,
      );
      return response.body === null
        ? response
        : new Response(await response.arrayBuffer(), response);
    },
  );
  app.all("/mcp", async (c) => handler.fetch(c.req.raw, { authInfo: c.var.authInfo }));

  return app;
};
