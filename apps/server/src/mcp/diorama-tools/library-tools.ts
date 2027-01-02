import { viewerPath } from "@diorama-server/core/orgs/org-paths";
import { typeId } from "@diorama-server/core/type-ids";
import type { z } from "zod";

import {
  archivedStateSchema,
  deleteDioramaOutputSchema,
  dioramaIdInputSchema,
  linkedDioramaListSchema,
  listDioramasInputSchema,
  pinDioramaInputSchema,
  pinnedStateSchema,
  restoreDioramaOutputSchema,
  showDioramasInputSchema,
} from "../../shared/diorama-tools.ts";
import { listPath, spaceListPath } from "../../shared/list-search.ts";
import { daysOf } from "../../shared/locale.ts";
import { libraryIcon } from "../app-icon.ts";
import { appUrl } from "../app-url.ts";
import type { McpAppsServer } from "../mcp-apps-server.ts";
import { summariseWith } from "../summaries.ts";
import { failed, guarded, modelOnly, refused, spaceNotFound, succeeded } from "../tool-results.ts";
import { viewerMeta } from "../view-resource.ts";

import type { DioramaToolsContext } from "./context.ts";

export const registerLibraryTools = (
  server: McpAppsServer,
  { config, principal, orgKind, dioramas, viewerResources }: DioramaToolsContext,
) => {
  const summarise = summariseWith(config, principal);

  const list = async ({
    query,
    cursor,
    scope,
    space_id: spaceId,
    archived,
    limit,
  }: z.infer<typeof listDioramasInputSchema>) => {
    const listed = await dioramas.list({ limit, cursor, query, scope, spaceId, archived });
    if (listed.outcome === "invalid") return failed(listed.message);
    if (listed.outcome === "not-found") return spaceNotFound();
    const space = listed.space && {
      id: typeId("spc", listed.space.id),
      name: listed.space.name,
    };
    const path = space
      ? spaceListPath(principal.orgSlug, space.id, listed)
      : listed.scope === undefined || listed.scope === "all"
        ? undefined
        : listPath(principal.orgSlug, { ...listed, scope: listed.scope });
    return succeeded(linkedDioramaListSchema, {
      ...(path === undefined ? {} : { list_url: appUrl(config, path) }),
      ...(listed.query === undefined ? {} : { query: listed.query }),
      ...(listed.scope === undefined ? {} : { scope: listed.scope }),
      ...(space === undefined ? {} : { space }),
      org_kind: orgKind,
      ...(listed.archived ? { archived: true } : {}),
      dioramas: listed.dioramas.map(summarise),
      ...(listed.pinnedDioramas === undefined
        ? {}
        : { pinned_dioramas: listed.pinnedDioramas.map(summarise) }),
      ...(listed.nextCursor === undefined ? {} : { next_cursor: listed.nextCursor }),
    });
  };

  server.registerTool(
    "list_dioramas",
    {
      title: "List dioramas",
      describeFor: (support) =>
        `${support === "none" ? "List or search dioramas. To show the user their dioramas, tell them what is listed and give them list_url." : "Look up dioramas for yourself: only you get the result, and the user sees nothing. To show the user their dioramas, call show_dioramas instead."} Lists those that are yours or shared with you directly, most recently updated first, or those whose title or description matches query. Give scope for other lists: all lists everything that the user can open. Give space_id for the dioramas in one space. Archived ones are left out unless archived is true.`,
      inputSchema: listDioramasInputSchema,
      outputSchema: linkedDioramaListSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      // The view calls it too, for further pages and searches.
    },
    guarded("list_dioramas", list),
  );

  server.registerTool(
    "show_dioramas",
    {
      // Hosts that list this tool as an entrypoint show its title as the app's name.
      title: config.appName,
      description:
        "Open an interactive view for the user, where they can search, open and manage their dioramas. Call it when they ask to see them, not to look one up: for that, call list_dioramas. The view starts with those that are theirs or shared with them directly, those in the space that space_id names, or those matching query. Where this client doesn't show MCP Apps, no view opens: tell them what is listed, and give them list_url.",
      onlyWithMcpApps: true,
      icons: [libraryIcon],
      inputSchema: showDioramasInputSchema,
      outputSchema: linkedDioramaListSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      _meta: viewerMeta(viewerResources.fullscreen, ["global", "thread"]),
    },
    guarded("show_dioramas", list),
  );

  server.registerTool(
    "delete_diorama",
    {
      title: "Delete diorama",
      description: `Delete a diorama that the user owns or manages: it stops opening for everyone, its links included, and leaves the user's lists. For ${daysOf(config.deletedRetention)}, unless the user deletes it permanently sooner, they can restore it with the button at restore_url, and you can with restore_diorama. After that, it is deleted permanently.`,
      inputSchema: dioramaIdInputSchema,
      outputSchema: deleteDioramaOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: { ui: modelOnly },
    },
    guarded("delete_diorama", async ({ diorama_id }) => {
      const deleted = await dioramas.delete(diorama_id);
      if (deleted.outcome !== "deleted") return refused(deleted);
      const deletedId = typeId("dio", diorama_id);
      return succeeded(deleteDioramaOutputSchema, {
        diorama_id: deletedId,
        deleted: true,
        restore_url: appUrl(config, viewerPath(principal.orgSlug, deletedId)),
      });
    }),
  );

  server.registerTool(
    "restore_diorama",
    {
      title: "Restore diorama",
      description:
        "Restore one of your deleted dioramas, as it was: its versions, comments, page data and links work again. To bring back an earlier version of a diorama that isn't deleted, use revert_to_version.",
      inputSchema: dioramaIdInputSchema,
      outputSchema: restoreDioramaOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: { ui: modelOnly },
    },
    guarded("restore_diorama", async ({ diorama_id }) => {
      const restored = await dioramas.restore(diorama_id);
      if (restored.outcome !== "restored") return refused(restored);
      return succeeded(restoreDioramaOutputSchema, {
        diorama_id: typeId("dio", diorama_id),
        restored: true,
      });
    }),
  );

  server.registerTool(
    "pin_diorama",
    {
      title: "Pin diorama",
      description:
        "Pin one of your dioramas, so the user's lists show it first, or unpin it. Pins are the user's own.",
      inputSchema: pinDioramaInputSchema,
      outputSchema: pinnedStateSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: { ui: modelOnly },
    },
    guarded("pin_diorama", async ({ diorama_id, pinned }) => {
      const changed = await dioramas.setPinned(diorama_id, pinned);
      if (changed.outcome !== "changed") return refused(changed);
      return succeeded(pinnedStateSchema, { diorama_id: typeId("dio", diorama_id), pinned });
    }),
  );

  const setArchived = (archived: boolean) =>
    guarded(
      archived ? "archive_diorama" : "unarchive_diorama",
      async ({ diorama_id }: z.infer<typeof dioramaIdInputSchema>) => {
        const changed = await dioramas.setArchived(diorama_id, archived);
        if (changed.outcome !== "changed") return refused(changed);
        return succeeded(archivedStateSchema, {
          diorama_id: typeId("dio", diorama_id),
          archived,
        });
      },
    );

  server.registerTool(
    "archive_diorama",
    {
      title: "Archive diorama",
      description:
        "Archive a diorama that the user owns or manages, to tidy up the user's lists: it's left out of them and of searches, but its links, views, comments and page data keep working. It is unarchived when its owner or a manager publishes a new version, or by unarchive_diorama.",
      inputSchema: dioramaIdInputSchema,
      outputSchema: archivedStateSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: { ui: modelOnly },
    },
    setArchived(true),
  );

  server.registerTool(
    "unarchive_diorama",
    {
      title: "Unarchive diorama",
      description: "Put an archived diorama of yours back in the user's lists.",
      inputSchema: dioramaIdInputSchema,
      outputSchema: archivedStateSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: { ui: modelOnly },
    },
    setArchived(false),
  );
};
