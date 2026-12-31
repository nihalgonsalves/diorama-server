import { isOwnedBy } from "@diorama-server/core/auth/diorama-owner";
import type { OrgMember } from "@diorama-server/core/auth/principal";
import type { DioramaService } from "@diorama-server/core/dioramas/diorama-service";
import type { DioramaForMember } from "@diorama-server/core/dioramas/diorama-store";
import { displayTitle } from "@diorama-server/core/dioramas/page-metadata";
import { typeId } from "@diorama-server/core/type-ids";
import {
  type McpServer,
  ResourceNotFoundError,
  ResourceTemplate,
} from "@modelcontextprotocol/server";

import type { Config } from "../config.ts";
import { dioramaUuidSchema } from "../shared/diorama-tools.ts";

import { dioramaWithFilesFor, ownerLabelFor } from "./summaries.ts";
import { guardedResource } from "./tool-results.ts";

const maxListed = 50;
const mimeType = "application/json";

const maxSlugLength = 48;

const slugOf = (title: string) =>
  title
    .normalize("NFKD")
    .replaceAll(/\p{M}/gu, "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .slice(0, maxSlugLength)
    .replaceAll(/^-|-$/g, "");

const uriTemplate = "diorama://{+id_and_title}";

const dioramaUri = (dioramaId: string, title: string) =>
  `diorama://${[typeId("dio", dioramaId), slugOf(title)].filter(Boolean).join("/")}`;

export const registerDioramaResources = (
  server: McpServer,
  {
    config,
    principal,
    dioramas,
  }: { config: Config; principal: OrgMember; dioramas: DioramaService },
) => {
  const withFiles = dioramaWithFilesFor(config, principal);

  const listedResource = (diorama: DioramaForMember) => {
    const title = displayTitle(diorama.currentVersion);
    return {
      uri: dioramaUri(diorama.id, title),
      name: title,
      title,
      // Claude Code's @ menu shows the description, not the title.
      description: isOwnedBy(diorama, principal.id)
        ? title
        : `${title} (shared by ${ownerLabelFor(principal, diorama)})`,
      mimeType,
      annotations: { lastModified: diorama.updatedAt.toString() },
    };
  };

  server.registerResource(
    "diorama",
    new ResourceTemplate(uriTemplate, {
      list: guardedResource("Listing diorama resources", async () => {
        const listed = await dioramas.list({ limit: maxListed });
        if (listed.outcome === "invalid") throw new Error(listed.message);
        const byId = new Map(
          [...(listed.pinnedDioramas ?? []), ...listed.dioramas].map((diorama) => [
            diorama.id,
            diorama,
          ]),
        );
        return { resources: [...byId.values()].slice(0, maxListed).map(listedResource) };
      }),
    }),
    {
      title: "Diorama",
      description:
        "A diorama's title, URL, current version and file list, without file contents. Its address is diorama:// and the diorama's id; the title after that is only for people.",
      mimeType,
    },
    guardedResource("Reading a diorama resource", async (uri: URL) => {
      const dioramaId = dioramaUuidSchema.safeParse(uri.hostname);
      const opened = dioramaId.success ? await dioramas.open(dioramaId.data) : undefined;
      if (!opened) throw new ResourceNotFoundError(uri.href);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType,
            text: JSON.stringify({
              ...withFiles(opened),
              next_step:
                "File contents aren't included. Read a file with read_diorama_file, and comments with list_comments.",
            }),
          },
        ],
      };
    }),
  );
};
