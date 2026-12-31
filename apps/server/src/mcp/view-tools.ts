import type { OrgMember } from "@diorama-server/core/auth/principal";
import type { SharingGrant } from "@diorama-server/core/sharing/proposal-service";
import type { McpServer } from "@modelcontextprotocol/server";
import { call, getRouter, isProcedure, ORPCError, traverseContractProcedures } from "@orpc/server";
import { z } from "zod";

import { destructiveTag, viewToolName } from "../shared/api.ts";
import { viewOutputFormOf } from "../shared/model-forms.ts";
import type { ViewRouter } from "../view-router.ts";

import { appOnly, asSent, failed, guarded, succeeded } from "./tool-results.ts";

const objectSchema = z.record(z.string(), z.unknown());

const annotationsFor = ({ method, tags }: { method?: string; tags?: readonly string[] }) => ({
  readOnlyHint: method === "GET",
  destructiveHint: method === "DELETE" || tags?.includes(destructiveTag) === true,
  idempotentHint: method === "GET" || method === "PUT" || method === "DELETE",
  openWorldHint: false,
});

/**
 * Each procedure of the view router becomes an app-only tool. Errors keep their oRPC form in
 * structured content, so the view's client throws them as the shell's does.
 */
export const registerViewTools = (
  server: McpServer,
  {
    router,
    principal,
    grant,
    clientName,
  }: {
    router: ViewRouter;
    principal: OrgMember;
    grant: SharingGrant;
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
            context: { principal, grant, viaApp: await clientName() },
          });
          return succeeded(objectSchema, objectSchema.parse(form?.forModel(output) ?? {}));
        } catch (error) {
          if (!(error instanceof ORPCError) || error.status >= 500) throw error;
          return { ...failed(error.message), structuredContent: error.toJSON() };
        }
      }),
    );
  });
};
