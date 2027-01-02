import { contentLifetimes } from "@diorama-server/core/content/content-access";
import {
  bootstrapUrl,
  contentEndpoints,
  createContentHosts,
} from "@diorama-server/core/content/content-hosts";
import { byPath } from "@diorama-server/core/dioramas/diorama-paths";
import { typeId } from "@diorama-server/core/type-ids";

import {
  browserLinkInputSchema,
  browserLinkOutputSchema,
  dioramaVersionInputSchema,
  downloadDioramaOutputSchema,
} from "../../shared/diorama-tools.ts";
import { fileTransferDocsPath } from "../../shared/docs.ts";
import type { McpAppsServer } from "../mcp-apps-server.ts";
import { authorshipFor, draftAuthorshipFor, fileSummary } from "../summaries.ts";
import {
  dioramaNotFound,
  failed,
  guarded,
  modelOnly,
  refused,
  succeeded,
} from "../tool-results.ts";

import { bearerCurl } from "./bearer-curl.ts";
import type { DioramaToolsContext } from "./context.ts";

export const registerAccessTools = (
  server: McpAppsServer,
  { config, principal, oauthGrantId, dioramas, contentAccess }: DioramaToolsContext,
) => {
  const hosts = createContentHosts(config);

  const draftLink = async (draftId: string) => {
    const held = await dioramas.getDraft({ oauthGrantId, draftId });
    if (held.outcome === "invalid") return failed(held.message);
    if (held.outcome !== "held") return refused(held);
    const draft = { dioramaId: held.draft.dioramaId, draftId };
    const begun = await contentAccess.beginAgentOpeningDraft(principal, {
      ...draft,
      oauthGrantId,
    });
    if (!begun) return failed("The draft ended meanwhile: call start_draft without draft_id.");
    return succeeded(browserLinkOutputSchema, {
      url: bootstrapUrl(hosts.draftOrigin(draft), begun.token, undefined),
      expires_at: begun.expiresAt.toString(),
      ...draftAuthorshipFor(principal, held.diorama),
    });
  };

  server.registerTool(
    "browser_link",
    {
      title: "Browser link",
      describeFor: (support) =>
        `Only to check one of your dioramas, or a draft before you publish it, yourself in a browser you control: return a link that signs that browser in to the diorama or the draft. Navigate to it directly. If you follow it from another page, it first shows a page with a button: wait a second, then click the button. Don't give the user this link: ${support === "none" ? "give them its diorama.url" : "show them the diorama with open_diorama or, where this client doesn't show MCP Apps, give them its diorama.url"}. For a draft, give them its preview_url. The link works once, within ${contentLifetimes.bootstrap.total("minutes")} minutes; that browser then stays signed in to this diorama or draft for up to ${contentLifetimes.agentGrant.total("minutes")} minutes while your connection to this server lasts, and shows each new version, or the draft's files as they then are, when the page next loads.`,
      inputSchema: browserLinkInputSchema,
      outputSchema: browserLinkOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    guarded("browser_link", async ({ shown }) => {
      if (shown.kind === "draft") return draftLink(shown.draftId);
      const { dioramaId } = shown;
      const begun = await contentAccess.beginAgentOpening(principal, { dioramaId, oauthGrantId });
      if (!begun) return dioramaNotFound();
      const contributors = await dioramas.pageContributors(dioramaId);
      if (!contributors) return dioramaNotFound();
      return succeeded(browserLinkOutputSchema, {
        url: bootstrapUrl(hosts.dioramaOrigin(begun.version.dioramaId), begun.token, undefined),
        expires_at: begun.expiresAt.toString(),
        ...authorshipFor(principal, contributors),
      });
    }),
  );

  const contentHosts = `*.${config.contentUrl.host}`;

  server.registerTool(
    "download_diorama",
    {
      title: "Download diorama",
      description: `Only for agents that can run shell commands with network access to ${contentHosts}: download the files of one version of your diorama with curl, such as images or a whole site to work on locally, so their content doesn't pass through this conversation. GET download_url followed by a file's path, or archive_url for every file as one uncompressed tar archive, with the Authorization header; it's read-only and works for ${contentLifetimes.download.total("minutes")} minutes. files lists each file with its sha256. Sandboxed shells may need ${contentHosts} allowed: if curl can't reach it, don't retry. Read text files with read_diorama_file instead. If the user needs the others, give them this link, which explains how to allow access: ${new URL(fileTransferDocsPath, config.publicUrl).href}. To publish changes, use start_draft, or edit_diorama for text.`,
      inputSchema: dioramaVersionInputSchema,
      outputSchema: downloadDioramaOutputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      _meta: { ui: modelOnly },
    },
    guarded("download_diorama", async ({ diorama_id, version_id }) => {
      const opened = await dioramas.open(diorama_id, version_id);
      // Pinned to the version whose files are listed, even if another is published meanwhile.
      const download =
        opened &&
        (await contentAccess.createDownloadToken(principal, {
          oauthGrantId,
          dioramaId: opened.diorama.id,
          versionId: opened.version.id,
        }));
      if (!opened || !download) return dioramaNotFound();
      const url = new URL("/", hosts.versionOrigin(download.version));
      const archiveUrl = new URL(contentEndpoints.archive, url);
      const { authorization, curl } = bearerCurl(download.token);
      return succeeded(downloadDioramaOutputSchema, {
        diorama_id: typeId("dio", opened.diorama.id),
        version_id: typeId("ver", download.version.versionId),
        download_url: url.href,
        authorization,
        expires_at: download.expiresAt.toString(),
        archive_url: archiveUrl.href,
        files: byPath(opened.files).map(fileSummary),
        ...authorshipFor(principal, opened.version.contentContributors),
        examples: {
          download: `${curl} --create-dirs -o ./download/index.html '${url.href}index.html'`,
          download_directory: `${curl} -o ./download.tar '${archiveUrl.href}' && mkdir -p ./download && tar -xf ./download.tar -C ./download && rm ./download.tar`,
        },
      });
    }),
  );
};
