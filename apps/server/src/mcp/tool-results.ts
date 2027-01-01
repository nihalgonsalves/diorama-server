import type { Refusal } from "@diorama-server/core/auth/authorization";
import { forbiddenMessage } from "@diorama-server/core/auth/refusal-messages";
import { inToolSpan, markSpanFailed } from "@diorama-server/telemetry/spans";
import {
  type CallToolResult,
  type InputRequiredResult,
  type McpServer,
  ProtocolError,
  ProtocolErrorCode,
  type StandardSchemaWithJSON,
} from "@modelcontextprotocol/server";
import type { ORPCError } from "@orpc/server";
import { z } from "zod";

import { dioramaAttributes } from "../diorama-attributes.ts";
import { logger } from "../logger.ts";

export const modelOnly = { visibility: ["model"] };

export const appOnly = { visibility: ["app"] };

export const mcpAppsMetaKeys = ["ui", "openai/ui"] as const;

/**
 * Fields that MCP Apps took from OpenAI's extension go under both keys: Claude and ChatGPT read
 * only OpenAI's so far.
 *
 * TODO: Drop once clients support the ext-app entrypoints natively.
 */
export const withOpenAiUi = (ui: Record<string, unknown>, shared: Record<string, unknown>) => ({
  ui: { ...ui, ...shared },
  "openai/ui": shared,
});

/**
 * Where people open the tool's view from the host's own UI, which calls it with `{}`: "global"
 * from the sidebar's list of apps, "thread" in a tab beside a conversation.
 */
export type EntrypointType = "global" | "thread";

/**
 * Claude Code reads only `structuredContent` when a tool has an output schema. Other clients read
 * only `content`.
 */
export const succeeded = <Schema extends z.ZodType<Record<string, unknown>>>(
  _schema: Schema,
  structuredContent: z.infer<Schema>,
) => ({
  content: [{ type: "text" as const, text: JSON.stringify(structuredContent) }],
  structuredContent,
});

export const failed = (text: string) => ({
  content: [{ type: "text" as const, text }],
  isError: true,
});

/**
 * Only as text: version 1 of the MCP SDK's client checks even an error's `structuredContent`
 * against the tool's output schema, and throws.
 */
export const failedForView = (error: Pick<ORPCError<string, unknown>, "toJSON">) =>
  failed(JSON.stringify(error.toJSON()));

export const dioramaNotFound = () => failed("No such diorama, or no access to it.");

export const spaceNotFound = () => failed("No such space, or no access to it.");

export const supportedPrompts = ({ server }: McpServer) => {
  // oxlint-disable-next-line typescript/no-deprecated -- the only accessor that covers both protocol eras
  const elicitation = server.getClientCapabilities()?.elicitation;
  return {
    url: elicitation?.url !== undefined,
    // Clients from before URL prompts declare neither kind.
    form: elicitation !== undefined && (elicitation.form !== undefined || !elicitation.url),
  };
};

export const refused = (refusal: Refusal, notFound = dioramaNotFound) =>
  refusal.outcome === "forbidden"
    ? failed(
        `${forbiddenMessage(refusal)} Nothing was changed. Tell the user instead of trying again.`,
      )
    : notFound();

const unexpectedFailure =
  "The server failed unexpectedly. Try again, or tell the user if it keeps failing.";

/** Unexpected errors are logged rather than shown: their messages can hold queries or internals. */
export const guarded =
  <Args extends unknown[], Result extends CallToolResult | InputRequiredResult>(
    name: string,
    handler: (...args: Args) => Promise<Result>,
  ) =>
  async (...args: Args): Promise<Result | CallToolResult> =>
    inToolSpan(name, dioramaAttributes(args[0]), async () => {
      try {
        return await handler(...args);
      } catch (error) {
        logger.error("A tool failed", { tool: name, error });
        markSpanFailed();
        return failed(unexpectedFailure);
      }
    });

/** `guarded` for resources, whose failures are protocol errors rather than results. */
export const guardedResource =
  <Args extends unknown[], Result>(name: string, handler: (...args: Args) => Promise<Result>) =>
  async (...args: Args): Promise<Result> => {
    try {
      return await handler(...args);
    } catch (error) {
      if (error instanceof ProtocolError) throw error;
      logger.error("Reading a resource failed", { resource: name, error });
      throw new ProtocolError(ProtocolErrorCode.InternalError, unexpectedFailure);
    }
  };

/**
 * For tool schemas holding the protocol's zod/mini parts, which classic zod's own
 * `~standard.jsonSchema` can't describe and `z.toJSONSchema` can.
 */
export const withJsonSchema = <Schema extends z.ZodType>(
  schema: Schema,
): StandardSchemaWithJSON<z.input<Schema>, z.output<Schema>> => {
  const describe =
    (io: "input" | "output") =>
    ({ target }: { target: string }) =>
      z.toJSONSchema(schema, {
        io,
        target: target === "draft-07" ? "draft-07" : "draft-2020-12",
        // Such as documents' JSON values, which may be anything.
        unrepresentable: "any",
      });
  return {
    "~standard": {
      ...schema["~standard"],
      jsonSchema: { input: describe("input"), output: describe("output") },
    },
  };
};

/** For a handler that parses its input itself: ids would otherwise be converted twice. */
export const asSent = (schema: z.ZodType): StandardSchemaWithJSON<unknown, unknown> => ({
  "~standard": {
    ...withJsonSchema(schema)["~standard"],
    validate: async (value) => {
      const { issues } = await schema["~standard"].validate(value);
      return issues ? { issues } : { value };
    },
  },
});
