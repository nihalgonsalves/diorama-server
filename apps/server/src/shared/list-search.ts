import { type ListScope, listScopes } from "@diorama-server/core/dioramas/diorama-store";
import { adminFeedbackPath, orgPath, spacePath } from "@diorama-server/core/orgs/org-paths";
import type { Org } from "@diorama-server/core/orgs/org-store";
import type { TypeId } from "@diorama-server/core/type-ids";

import type { FeedbackSource } from "./feedback.ts";

export type ListSearch = { query: string | undefined; scope: ListScope; archived: boolean };

export const scopesIn = ({ kind }: Pick<Org, "kind">): readonly ListScope[] =>
  kind === "personal" ? listScopes.filter((scope) => scope !== "everyone") : listScopes;

const atOrg = (orgName: string | undefined) =>
  orgName === undefined ? undefined : `at ${orgName}`;

const joined = (label: string, detail: string | undefined) =>
  detail === undefined ? label : `${label} ${detail}`;

export const everyoneAt = (orgName: string | undefined) => joined("everyone", atOrg(orgName));

export const scopeLabel = (
  scope: ListScope,
  orgName: string | undefined,
): { label: string; detail?: string | undefined } =>
  ({
    direct: { label: "Home" },
    owned: { label: "Owned", detail: "by me" },
    shared: { label: "Shared", detail: "with me" },
    everyone: { label: "Everyone", detail: atOrg(orgName) },
  })[scope];

export const scopeName = (scope: ListScope, orgName: string | undefined) => {
  const { label, detail } = scopeLabel(scope, orgName);
  return joined(label, detail);
};

export const pagedPath = <Path extends string>(
  path: Path,
  page: number,
  filters: Record<string, string> = {},
) => {
  const params = new URLSearchParams(filters);
  if (page > 1) params.set("page", String(page));
  return params.size > 0 ? (`${path}?${params}` as const) : path;
};

const withSearch = <Path extends string>(
  path: Path,
  { query, scope, archived }: ListSearch,
  page: number,
) =>
  pagedPath(path, page, {
    ...(query !== undefined && { q: query }),
    ...(scope !== "direct" && { scope }),
    ...(archived && { archived: "true" }),
  });

export const feedbackListPath = (orgSlug: string, from: FeedbackSource | undefined, page: number) =>
  pagedPath(adminFeedbackPath(orgSlug), page, from && { from });

export const listPath = (orgSlug: string, search: ListSearch, page = 1) =>
  withSearch(orgPath(orgSlug), search, page);

export const spaceListPath = (
  orgSlug: string,
  spaceId: TypeId<"spc">,
  search: Omit<ListSearch, "scope">,
  page = 1,
) => withSearch(spacePath(orgSlug, spaceId), { ...search, scope: "direct" }, page);
