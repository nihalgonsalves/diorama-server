import type { OrgMember } from "@diorama-server/core/auth/principal";
import { viewerPath } from "@diorama-server/core/orgs/org-paths";
import type { TypeId } from "@diorama-server/core/type-ids";

import type { Config } from "../config.ts";

export const appUrl = ({ publicUrl }: Pick<Config, "publicUrl">, path: string) =>
  new URL(path, publicUrl).href;

export const versionUrlFor =
  (config: Config, { orgSlug }: OrgMember) =>
  (dioramaId: TypeId<"dio">, versionId: TypeId<"ver">) =>
    appUrl(config, viewerPath(orgSlug, dioramaId, versionId));
