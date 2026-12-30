import { jsonCodec } from "@diorama-server/core/json-codec";
import { App } from "@modelcontextprotocol/ext-apps";
import {
  type ClientLink,
  createORPCClient,
  createORPCErrorFromJson,
  isORPCErrorJson,
} from "@orpc/client";
import { type ContractRouterClient, getContractRouter, isContractProcedure } from "@orpc/contract";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import { z } from "zod";

import { viewContract, viewToolName } from "../../shared/api.ts";
import { viewOutputFormOf } from "../../shared/model-forms.ts";
import { version } from "../../shared/version.ts";
import { viewDisplayModes } from "../../shared/view-display-modes.ts";
import type { ViewApi } from "../api-client.ts";

export const app = new App(
  { name: "diorama-viewer", version },
  // oxlint-disable-next-line typescript/no-deprecated -- for hosts that don't read the resource's modes
  { availableDisplayModes: [...viewDisplayModes] },
  // Sized by `reportViewSize`, which counts open overlays.
  { autoResize: false },
);

export const viewTeardown = new AbortController();

/** Hosts may first ask the person. */
const personAnswerTimeout = Temporal.Duration.from({ minutes: 10 });

export const openHostLink = async (url: string) => {
  const { isError } = await app.openLink(
    { url },
    { timeout: personAnswerTimeout.total("milliseconds") },
  );
  return isError === true ? "refused" : "opened";
};

export const sendHostMessage = async (
  content: Parameters<typeof app.sendMessage>[0]["content"],
) => {
  const { isError } = await app.sendMessage({ role: "user", content });
  return isError === true ? "refused" : "sent";
};

const objectSchema = z.record(z.string(), z.unknown());

/**
 * For servers added with `claude mcp` or `.mcp.json`, Claude Desktop drops `structuredContent` from
 * the answers to a view's calls (December 2026), but keeps the JSON copy in `content`.
 */
export const callServerTool = async (
  ...call: Parameters<typeof app.callServerTool>
): ReturnType<typeof app.callServerTool> => {
  const result = await app.callServerTool(...call);
  if (result.structuredContent !== undefined || result.isError === true) return result;
  const copy = result.content.find((block) => block.type === "text")?.text;
  const parsed = jsonCodec(objectSchema).safeParse(copy);
  return parsed.success ? { ...result, structuredContent: parsed.data } : result;
};

export const callTool = async (name: string, args: Record<string, unknown>) => {
  viewTeardown.signal.throwIfAborted();
  const result = await callServerTool({ name, arguments: args });
  if (result.isError === true) {
    throw isORPCErrorJson(result.structuredContent)
      ? createORPCErrorFromJson(result.structuredContent)
      : new Error(`${name} failed`);
  }
  return result.structuredContent;
};

const viewToolLink: ClientLink<object> = {
  call: async (path, input) => {
    const output = await callTool(viewToolName(path), objectSchema.parse(input));
    const procedure = getContractRouter(viewContract, path);
    const outputSchema: unknown = isContractProcedure(procedure)
      ? procedure["~orpc"].outputSchema
      : undefined;
    return outputSchema === undefined
      ? undefined
      : viewOutputFormOf(outputSchema).forPeople(output);
  },
};

const viewClient: ContractRouterClient<typeof viewContract> = createORPCClient(viewToolLink);

export const viewApi: ViewApi = createTanstackQueryUtils(viewClient);
