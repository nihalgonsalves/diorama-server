import type { OrgMember } from "@diorama-server/core/auth/principal";
import { call, getRouter, isProcedure, ORPCError, traverseContractProcedures } from "@orpc/server";
import { z } from "zod";

import { destructiveTag, viewToolName } from "../shared/api.ts";
import { viewOutputFormOf } from "../shared/model-forms.ts";
import type { ViewRouter } from "../view-router.ts";

import type { ExplicitToolAnnotations, McpAppsServer } from "./mcp-apps-server.ts";
import { appOnly, asSent, failedForView, guarded, succeeded } from "./tool-results.ts";

const objectSchema = z.record(z.string(), z.unknown());

const annotationsFor = ({
  method,
  tags,
}: {
  method?: string;
  tags?: readonly string[];
}): ExplicitToolAnnotations =>
  method === "GET"
    ? { readOnlyHint: true, destructiveHint: false, openWorldHint: false }
    : {
        readOnlyHint: false,
        destructiveHint: method === "DELETE" || tags?.includes(destructiveTag) === true,
        idempotentHint: method === "PUT" || method === "DELETE",
        openWorldHint: false,
      };

/**
 * Each procedure of the view router becomes an app-only tool. Errors keep their oRPC
 * form, so the view's client throws them as the shell's does.
 */
export const registerViewTools = (
  server: McpAppsServer,
  {
    router,
    principal,
    sharesFromChat,
    clientName,
  }: {
    router: ViewRouter;
    principal: OrgMember;
    sharesFromChat: boolean;
    clientName: () => Promise<string>;
  },
) => {
  traverseContractProcedures({ router, path: [] }, ({ path }) => {
    const name = viewToolName(path);
    const procedure = getRouter(router, path);
    if (!isProcedure(procedure)) throw new Error(`No procedure for ${name}`);
    const { route } = procedure["~orpc"];
    const inputSchema: unknown = procedure["~orpc"].inputSchema;
    const outputSchema: unknown = procedure["~orpc"].outputSchema;
    if (!(inputSchema instanceof z.ZodObject)) throw new Error(`${name} needs an input`);
    const form = outputSchema === undefined ? undefined : viewOutputFormOf(outputSchema);
    server.registerTool(
      name,
      {
        title: route.summary ?? name,
        description: `For the diorama viewer only. ${route.description ?? ""}`,
        inputSchema: asSent(inputSchema),
        // Clients that read only structured content need one even when there's nothing to say.
        outputSchema: form?.modelSchema ?? z.object({}),
        annotations: annotationsFor(route),
        _meta: { ui: appOnly },
      },
      guarded(name, async (input: unknown) => {
        try {
          const output: unknown = await call(procedure, input, {
            context: { principal, app: { name: await clientName(), sharesFromChat } },
          });
          return succeeded(objectSchema, objectSchema.parse(form?.forModel(output) ?? {}));
        } catch (error) {
          if (!(error instanceof ORPCError) || error.status >= 500) throw error;
          return failedForView(error);
        }
      }),
    );
  });
};
