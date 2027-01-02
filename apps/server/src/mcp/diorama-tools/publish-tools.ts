import {
  createDioramaInputSchema,
  duplicateDioramaInputSchema,
  editDioramaInputSchema,
  linkedPublishedSchema,
  publishedResultMeta,
  revertedSchema,
  revertToVersionInputSchema,
} from "../../shared/diorama-tools.ts";
import type { McpAppsServer } from "../mcp-apps-server.ts";
import { guarded, succeeded } from "../tool-results.ts";
import { viewerMeta } from "../view-resource.ts";

import type { DioramaToolsContext } from "./context.ts";
import { encodeFiles, textEdits } from "./file-inputs.ts";
import { pageHelp, resolvesHelp, shownHelp } from "./help.ts";
import { publishFailure, publishResultsFor } from "./publish-results.ts";

export const registerPublishTools = (
  server: McpAppsServer,
  { config, principal, dioramas, viewerResources, pageEssentials }: DioramaToolsContext,
) => {
  const viewer = viewerMeta(viewerResources.inline);

  const { publishedOutput, publishResult } = publishResultsFor(config, principal);

  server.registerTool(
    "create_diorama",
    {
      title: "Create diorama",
      describeFor: (support) =>
        `Publish an HTML page as a new diorama. A diorama is any web app or page, such as a report, a dashboard, a diagram or a small tool. Do not make it look like a miniature scene unless the user asks for one. content is the diorama's index.html, and files are its other text files, such as a stylesheet or an SVG image. For binary files such as photos, or a large site, use start_draft if you can run shell commands. The diorama starts private to you. To change an existing diorama, use edit_diorama. ${shownHelp[support]}\n\n${pageEssentials}`,
      inputSchema: createDioramaInputSchema,
      outputSchema: linkedPublishedSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      _meta: viewer,
    },
    guarded("create_diorama", async ({ content, files }) =>
      publishResult(
        await dioramas.create({
          files: encodeFiles([{ path: "index.html", content }, ...files]),
        }),
      ),
    ),
  );

  server.registerTool(
    "revert_to_version",
    {
      title: "Revert to version",
      describeFor: (support) =>
        `Publish the files of an earlier version of a diorama again, as a new version. The new version has the earlier one's files, title, description and data rules. Every other version stays in the history, and page data stays as it is. Only for a diorama that isn't deleted: restore_diorama brings back a deleted one. ${shownHelp[support]}`,
      inputSchema: revertToVersionInputSchema,
      outputSchema: revertedSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      _meta: viewer,
    },
    guarded("revert_to_version", async ({ diorama_id, version_id, base_version_id }) => {
      const result = await dioramas.restoreVersion({
        dioramaId: diorama_id,
        versionId: version_id,
        baseVersionId: base_version_id,
      });
      if (result.outcome !== "published") return publishFailure(result);
      return {
        ...succeeded(revertedSchema, { ...publishedOutput(result), page_data: "unchanged" }),
        _meta: publishedResultMeta,
      };
    }),
  );

  server.registerTool(
    "duplicate_diorama",
    {
      title: "Duplicate diorama",
      describeFor: (support) =>
        `Copy one version of a diorama, its files only, into a new diorama of yours: its page data and comments stay behind. Give title, and description if it should change, to tell the copy apart. ${shownHelp[support]}`,
      inputSchema: duplicateDioramaInputSchema,
      outputSchema: linkedPublishedSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      _meta: viewer,
    },
    guarded(
      "duplicate_diorama",
      async ({ diorama_id: dioramaId, version_id: versionId, ...details }) =>
        publishResult(await dioramas.duplicate({ dioramaId, versionId, details })),
    ),
  );

  server.registerTool(
    "edit_diorama",
    {
      title: "Edit diorama",
      describeFor: (support) =>
        `Publish a new version of one of your dioramas. One call can change several text files, and they publish as one version. Files that you don't name stay as they are. For small changes, use edits: read the file with read_diorama_file first, unless you wrote it in this conversation. For new files, or to replace most of a file, use files. A path can be in only one of files, edits and remove. If one change can't be applied, nothing is published. To rename the diorama, edit index.html's <title>. If base_version_id is no longer current, read the files again and retry. For binary files such as photos, use start_draft if you can run shell commands. ${resolvesHelp} ${pageHelp} ${shownHelp[support]}`,
      inputSchema: editDioramaInputSchema,
      outputSchema: linkedPublishedSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      _meta: viewer,
    },
    guarded(
      "edit_diorama",
      async ({ diorama_id, base_version_id, files, edits, remove, resolves }) =>
        publishResult(
          await dioramas.publishChanges({
            dioramaId: diorama_id,
            baseVersionId: base_version_id,
            files: encodeFiles(files),
            edits: textEdits(edits),
            remove,
            resolves,
          }),
        ),
    ),
  );
};
