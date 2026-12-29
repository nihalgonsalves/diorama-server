import type { Diorama } from "@diorama-server/core/dioramas/diorama-store";
import { viewerPath } from "@diorama-server/core/orgs/org-paths";
import { type TypeId, typeId } from "@diorama-server/core/type-ids";

import type { Config } from "../config.ts";

export const appUrl = ({ publicUrl }: Pick<Config, "publicUrl">, path: string) =>
  new URL(path, publicUrl).href;

export const versionUrlFor =
  (config: Config) =>
  ({ id, orgSlug }: Pick<Diorama, "id" | "orgSlug">, versionId: TypeId<"ver">) =>
    appUrl(config, viewerPath(orgSlug, typeId("dio", id), versionId));
