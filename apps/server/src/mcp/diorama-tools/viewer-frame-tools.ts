import {
  bootstrapUrl,
  contentEndpoints,
  createContentHosts,
  withFrameAncestors,
} from "@diorama-server/core/content/content-hosts";
import { displayTitle } from "@diorama-server/core/dioramas/page-metadata";
import { typeId } from "@diorama-server/core/type-ids";
import { ORPCError } from "@orpc/server";

import {
  dioramaBootstrapInputSchema,
  dioramaBootstrapSchema,
  dioramaThumbnailSchema,
  dioramaVersionInputSchema,
  dioramaViewInputSchema,
  dioramaViewSchema,
} from "../../shared/diorama-tools.ts";
import type { McpAppsServer } from "../mcp-apps-server.ts";
import { authorshipFor, versionEntryFor } from "../summaries.ts";
import { appOnly, dioramaNotFound, failedForView, guarded, succeeded } from "../tool-results.ts";

import type { DioramaToolsContext } from "./context.ts";

const notFoundForView = () =>
  failedForView(new ORPCError("NOT_FOUND", { message: "No such diorama, or no access to it." }));

export const registerViewerFrameTools = (
  server: McpAppsServer,
  { config, principal, oauthGrantId, dioramas, contentAccess }: DioramaToolsContext,
) => {
  const hosts = createContentHosts(config);
  const versionEntry = versionEntryFor(principal);

  server.registerTool(
    "get_diorama_view",
    {
      title: "Get diorama view",
      description:
        "For the diorama viewer only: where to frame one version of a diorama from its own host.",
      inputSchema: dioramaViewInputSchema,
      outputSchema: dioramaViewSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      _meta: { ui: appOnly },
    },
    guarded("get_diorama_view", async ({ diorama_id, version_id, ancestors }) => {
      const viewed = await dioramas.view(diorama_id, version_id);
      if (!viewed) return notFoundForView();
      const authorship = authorshipFor(principal, viewed.version.contentContributors);
      return succeeded(dioramaViewSchema, {
        diorama_id: typeId("dio", viewed.diorama.id),
        version_id: typeId("ver", viewed.version.id),
        version_number: viewed.version.number,
        title: displayTitle(viewed.version),
        ...authorship,
        role: viewed.role,
        versions: viewed.versions.map(versionEntry),
        frame_url: new URL(withFrameAncestors(contentEndpoints.frame, ancestors), hosts.embedOrigin)
          .href,
        begin_url: new URL(
          withFrameAncestors(contentEndpoints.begin, [hosts.embedOrigin, ...ancestors]),
          hosts.versionOrigin({
            dioramaId: viewed.diorama.id,
            versionId: viewed.version.id,
          }),
        ).href,
      });
    }),
  );

  server.registerTool(
    "get_diorama_thumbnail",
    {
      title: "Get diorama thumbnail",
      description:
        "For the diorama viewer only: the image a version's og:image names, while it is the current version.",
      inputSchema: dioramaVersionInputSchema.required(),
      outputSchema: dioramaThumbnailSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      _meta: { ui: appOnly },
    },
    guarded("get_diorama_thumbnail", async ({ diorama_id, version_id }) => {
      const thumbnail = await dioramas.thumbnail(diorama_id, version_id);
      if (!thumbnail) return dioramaNotFound();
      const data = (await new Response(await thumbnail.stream()).bytes()).toBase64();
      return succeeded(dioramaThumbnailSchema, { content_type: thumbnail.file.contentType, data });
    }),
  );

  server.registerTool(
    "bootstrap_diorama_view",
    {
      title: "Bootstrap diorama view",
      description:
        "For the diorama viewer only: a single-use URL that signs its frame in to one version of a diorama.",
      inputSchema: dioramaBootstrapInputSchema,
      outputSchema: dioramaBootstrapSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      _meta: { ui: appOnly },
    },
    guarded(
      "bootstrap_diorama_view",
      async ({ diorama_id, version_id, binding_hash, ancestors, path }) => {
        const begun = await contentAccess.beginViewing(principal, {
          dioramaId: diorama_id,
          versionId: version_id,
          heldBy: { kind: "oauth", oauthGrantId },
          frameAncestors: [hosts.embedOrigin, ...ancestors],
          bindingHash: binding_hash,
        });
        if (!begun) return notFoundForView();
        return succeeded(dioramaBootstrapSchema, {
          bootstrap_url: bootstrapUrl(hosts.versionOrigin(begun.version), begun.token, path),
        });
      },
    ),
  );
};
