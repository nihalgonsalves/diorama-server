import { orgPath } from "@diorama-server/core/orgs/org-paths";
import type { TypeId } from "@diorama-server/core/type-ids";

export const downloadRoute = "/org/:orgSlug/downloads/:dioramaId/:versionId";

export const downloadPath = (orgSlug: string, dioramaId: TypeId<"dio">, versionId: TypeId<"ver">) =>
  `${orgPath(orgSlug)}/downloads/${dioramaId}/${versionId}`;
