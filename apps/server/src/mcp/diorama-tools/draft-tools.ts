import type { OrgMember } from "@diorama-server/core/auth/principal";
import { createContentHosts } from "@diorama-server/core/content/content-hosts";
import { dioramaLimits } from "@diorama-server/core/dioramas/diorama-limits";
import { byPath } from "@diorama-server/core/dioramas/diorama-paths";
import type { DioramaForMember } from "@diorama-server/core/dioramas/diorama-store";
import type { DraftWithFiles } from "@diorama-server/core/dioramas/draft-store";
import {
  type DraftBaseMoved,
  draftLifetime,
  uploadTokenLifetime,
} from "@diorama-server/core/dioramas/service/drafting";
import { typeId } from "@diorama-server/core/type-ids";

import { contentDigestOption, draftUrl } from "../../routes/drafts.ts";
import {
  type DraftSummary,
  editDraftInputSchema,
  editDraftOutputSchema,
  linkedPublishedSchema,
  publishDraftInputSchema,
  startDraftInputSchema,
  startDraftOutputSchema,
} from "../../shared/diorama-tools.ts";
import { fileTransferDocsPath } from "../../shared/docs.ts";
import { fence } from "../../shared/untrusted.ts";
import type { McpAppsServer } from "../mcp-apps-server.ts";
import { draftAuthorshipFor, fileSummary } from "../summaries.ts";
import { failed, guarded, modelOnly, refused, succeeded } from "../tool-results.ts";
import { viewerMeta } from "../view-resource.ts";

import { bearerCurl } from "./bearer-curl.ts";
import type { DioramaToolsContext } from "./context.ts";
import { encodeFiles, textEdits } from "./file-inputs.ts";
import { pageHelp, resolvesHelp, shownHelp } from "./help.ts";
import { publishResultsFor } from "./publish-results.ts";

const draftSummaryFor = (
  principal: OrgMember,
  hosts: ReturnType<typeof createContentHosts>,
  { draft, diorama, files }: DraftWithFiles & { diorama: DioramaForMember | undefined },
): DraftSummary => ({
  draft_id: typeId("dft", draft.id),
  diorama_id: typeId("dio", draft.dioramaId),
  ...(draft.kind === "existing" ? { base_version_id: typeId("ver", draft.baseVersionId) } : {}),
  draft_expires_at: draft.expiresAt.toString(),
  preview_url: new URL("/", hosts.draftOrigin({ dioramaId: draft.dioramaId, draftId: draft.id }))
    .href,
  files: byPath(files).map(fileSummary),
  authorship: draftAuthorshipFor(principal, diorama),
});

const maxListedChanges = 50;

const baseMovedFailure = (
  principal: OrgMember,
  {
    diorama,
    baseVersionId,
    currentVersionId,
    changedPaths,
    addedPaths,
    removedPaths,
  }: DraftBaseMoved,
) => {
  const changes = [
    ...changedPaths.map((path) => `changed: ${path}`),
    ...addedPaths.map((path) => `added: ${path}`),
    ...removedPaths.map((path) => `removed: ${path}`),
  ];
  const unlisted = changes.length - maxListedChanges;
  const current = typeId("ver", currentVersionId);
  const between = `the draft's base version, ${typeId("ver", baseVersionId)}, and ${current}`;
  const listed =
    changes.length === 0
      ? [`No files changed between ${between}.`]
      : [
          `These files changed between ${between}:`,
          fence({
            text: [
              ...changes.slice(0, maxListedChanges),
              ...(unlisted > 0 ? [`and ${unlisted} more`] : []),
            ].join("\n"),
            author: draftAuthorshipFor(principal, diorama).author,
          }),
        ];
  return failed(
    [
      `Nothing was published, and the draft stays. Another version was published after this draft started: the current version is ${current}.`,
      ...listed,
      `To publish your changes, call start_draft with diorama_id ${typeId("dio", diorama.id)}. The new draft starts with the files of the current version. Apply your changes to it again: upload the folder again, or call edit_draft with the same edits. Then call publish_draft with the new draft_id. Until this draft expires, read its files with read_diorama_file and its draft_id.`,
    ].join("\n"),
  );
};

export const registerDraftTools = (
  server: McpAppsServer,
  { config, principal, oauthGrantId, dioramas, viewerResources }: DioramaToolsContext,
) => {
  const hosts = createContentHosts(config);
  const viewer = viewerMeta(viewerResources.inline);
  const { publishResult } = publishResultsFor(config, principal);
  const appHost = config.publicUrl.host;

  server.registerTool(
    "start_draft",
    {
      title: "Start draft",
      description: `Start a draft of a diorama's next version, to prepare it in several steps or to send files with curl, so that their content doesn't pass through this conversation. Use it for multi-file sites, images and large pages. A draft is the complete file list of the next version. It starts with the files of the current version, or with none if empty is true or the diorama is new. Others can't see a draft until publish_draft publishes it. Before that, check it in a browser you control with browser_link and draft_id. preview_url shows it to the person you act for, and to nobody else: don't offer it to others.

For small changes to text files, use edit_draft. For everything else, you need a shell with network access to ${appHost}. Change the files at upload_url with the Authorization header, as examples show:
- PUT a file at its path, such as css/site.css, with its SHA-256 in a Content-Digest header. It replaces any file at that path.
- PUT an uncompressed tar archive of a directory at upload_url itself, without a digest. Files that the archive doesn't hold stay in the draft: to replace the whole site with the archive, start the draft with empty set to true.
- GET or DELETE a file at its path.

The header works for ${uploadTokenLifetime.total("minutes")} minutes: for a new one, call start_draft with only draft_id. The draft is deleted ${draftLifetime.total("days")} days after its last change, or when this connection ends. A new diorama needs an index.html. Its diorama_id is reserved, but other tools refuse it until publish_draft first publishes it. Sandboxed shells may need ${appHost} allowed. To only download files, use download_diorama.`,
      inputSchema: startDraftInputSchema,
      outputSchema: startDraftOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      _meta: { ui: modelOnly },
    },
    guarded("start_draft", async ({ diorama_id, empty, draft_id }) => {
      const started = await (draft_id === undefined
        ? dioramas.startDraft({ oauthGrantId, dioramaId: diorama_id, empty })
        : dioramas.renewUploadToken({ oauthGrantId, draftId: draft_id }));
      if (started.outcome === "invalid") return failed(started.message);
      if (started.outcome !== "started") return refused(started);
      const { token, tokenExpiresAt } = started;
      const url = draftUrl(config, typeId("dft", started.draft.id));
      const { authorization, curl } = bearerCurl(token);
      return succeeded(startDraftOutputSchema, {
        ...draftSummaryFor(principal, hosts, started),
        upload_url: url.href,
        authorization,
        expires_at: tokenExpiresAt.toString(),
        limits: {
          max_files: dioramaLimits.maxFiles,
          max_file_bytes: dioramaLimits.maxFileBytes,
          max_version_bytes: dioramaLimits.maxVersionBytes,
        },
        examples: {
          upload: `p=index.html; ${curl} ${contentDigestOption('"./site/$p"')} -T "./site/$p" '${url.href}'"$p"`,
          upload_directory: `COPYFILE_DISABLE=1 tar --no-xattrs -cf - -C ./site . | ${curl} -X PUT -H 'Content-Type: application/x-tar' --data-binary @- '${url.href}'`,
          download: `${curl} -o ./site/index.html '${url.href}index.html'`,
          delete: `${curl} -X DELETE '${url.href}css/old.css'`,
        },
        if_unreachable: `Your shell must reach ${appHost}. If curl can't (a refused connection, a failed DNS lookup or a proxy's 403), don't retry: send text files with edit_draft's files instead. Binary files can't be published without it. If the user needs them, or the site is too large to send as text, give them this link, which explains how to allow access: ${new URL(fileTransferDocsPath, config.publicUrl).href}`,
      });
    }),
  );

  server.registerTool(
    "edit_draft",
    {
      title: "Edit draft",
      description:
        "Change text files in a draft from start_draft without a shell and without publishing. It takes the same files, edits and remove as edit_diorama. If one change can't be applied, nothing is changed. Read a file of the draft with read_diorama_file and draft_id first, unless you wrote it in this conversation. If the draft changed since you read it, the edits apply to its files as they are now, and files replaces whatever is at those paths. To check the result in a browser, use browser_link with draft_id. To publish it, call publish_draft.",
      inputSchema: editDraftInputSchema,
      outputSchema: editDraftOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      _meta: { ui: modelOnly },
    },
    guarded("edit_draft", async ({ draft_id, files, edits, remove }) => {
      const edited = await dioramas.editDraft({
        oauthGrantId,
        draftId: draft_id,
        files: encodeFiles(files),
        edits: textEdits(edits),
        remove,
      });
      if (edited.outcome === "invalid") return failed(edited.message);
      if (edited.outcome !== "edited") return refused(edited);
      return succeeded(editDraftOutputSchema, {
        ...draftSummaryFor(principal, hosts, edited),
        changed_paths: edited.changedPaths.toSorted(),
        removed_paths: edited.removedPaths.toSorted(),
      });
    }),
  );

  server.registerTool(
    "publish_draft",
    {
      title: "Publish draft",
      describeFor: (support) =>
        `Publish a draft's files, exactly as they are now, as a new diorama or as a new version of the diorama that the draft is for. This ends the draft. If another version was published after start_draft, nothing is published and the draft stays: the result lists the files that changed meanwhile, and you start a new draft and apply your changes to it again. ${resolvesHelp} ${pageHelp} ${shownHelp[support]}`,
      inputSchema: publishDraftInputSchema,
      outputSchema: linkedPublishedSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      _meta: viewer,
    },
    guarded("publish_draft", async ({ draft_id, resolves }) => {
      const published = await dioramas.publishDraft({
        oauthGrantId,
        draftId: draft_id,
        resolves,
      });
      return published.outcome === "base-moved"
        ? baseMovedFailure(principal, published)
        : publishResult(
            published,
            "Nothing was published, and the draft stays. Start a new draft with start_draft, apply your changes to it again, and publish that.",
          );
    }),
  );
};
