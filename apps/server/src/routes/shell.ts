import type { OrgMember } from "@diorama-server/core/auth/principal";
import {
  contentEndpoints,
  createContentHosts,
  returnPathParam,
  withFrameAncestors,
} from "@diorama-server/core/content/content-hosts";
import { displayTitle } from "@diorama-server/core/dioramas/page-metadata";
import type { OrgStore } from "@diorama-server/core/orgs/org-store";
import type { Services } from "@diorama-server/core/services";
import { typeId } from "@diorama-server/core/type-ids";
import { returnPathSchema } from "@diorama-server/protocol/shell";
import { z } from "zod";

import type { Config } from "../config.ts";
import { ownerLabelFor, versionEntryFor } from "../mcp/summaries.ts";
import { dioramaUuidSchema, versionUuidSchema } from "../shared/diorama-tools.ts";
import type { ShellConfig } from "../shared/shell.ts";

const paramsSchema = z.object({
  slug: z.string(),
  id: dioramaUuidSchema,
  versionId: versionUuidSchema.optional(),
});
const querySchema = z.object({ [returnPathParam]: z.optional(returnPathSchema) });

export const createShellData = ({
  config,
  dioramasFor,
  orgs,
}: {
  config: Config;
  dioramasFor: Services["dioramasFor"];
  orgs: Pick<OrgStore, "getOrg">;
}) => {
  const hosts = createContentHosts(config);
  const beginPath = withFrameAncestors(contentEndpoints.begin, [config.publicUrl.origin]);

  return async (
    principal: OrgMember,
    {
      params,
      query,
    }: { params: { slug: string; id: string; versionId?: string | undefined }; query: string },
  ) => {
    const parsedParams = paramsSchema.safeParse(params);
    if (!parsedParams.success) return { outcome: "not-found" } as const;
    const parsedQuery = querySchema.safeParse(Object.fromEntries(new URLSearchParams(query)));
    if (!parsedQuery.success) return { outcome: "invalid" } as const;

    const { slug, id: dioramaId, versionId } = parsedParams.data;
    const dioramas = dioramasFor(principal);
    const [viewed, org] = await Promise.all([
      dioramas.view(dioramaId, versionId),
      orgs.getOrg(principal.orgId),
    ]);
    if (!viewed) {
      const deleted = await dioramas.getDeleted(dioramaId);
      if (deleted?.orgSlug !== slug) return { outcome: "not-found" } as const;
      return {
        outcome: "deleted",
        dioramaId: typeId("dio", dioramaId),
        title: displayTitle(deleted.currentVersion),
        purgeDueAt: deleted.deletedAt.add(config.deletedRetention).toString(),
      } as const;
    }
    if (viewed.diorama.orgSlug !== slug) return { outcome: "not-found" } as const;
    const shellConfig: ShellConfig = {
      appName: config.appName,
      orgSlug: viewed.diorama.orgSlug,
      homeOrgSlug: principal.orgSlug,
      role: viewed.role,
      owner: ownerLabelFor(principal, viewed.diorama),
      inSpace: viewed.diorama.owner.type === "space",
      hasSpaces: org.kind === "team",
      sharedWithYou: viewed.diorama.hasOwnEntry,
      visibility: viewed.diorama.visibility,
      dioramaId: typeId("dio", dioramaId),
      title: displayTitle(viewed.version),
      description: viewed.version.description,
      hasThumbnail: viewed.version.thumbnailPath !== undefined,
      pinned: viewed.diorama.pinned ?? false,
      archived: viewed.diorama.archived,
      versionId: versionId === undefined ? undefined : typeId("ver", versionId),
      versions: viewed.versions.map(versionEntryFor(principal)),
      path: parsedQuery.data[returnPathParam],
      shownVersionId: typeId("ver", viewed.version.id),
      contentOrigin: hosts.versionOrigin({ dioramaId, versionId: viewed.version.id }),
      beginPath,
    };
    return { outcome: "found", config: shellConfig } as const;
  };
};

export type ShellData = ReturnType<typeof createShellData>;
