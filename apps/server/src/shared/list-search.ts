import { type ListScope, listScopes } from "@diorama-server/core/dioramas/diorama-store";
import { orgPath } from "@diorama-server/core/orgs/org-paths";
import type { Org } from "@diorama-server/core/orgs/org-store";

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
    owned: { label: "Owned by me" },
    shared: { label: "Shared", detail: "with me" },
    everyone: { label: "Everyone", detail: atOrg(orgName) },
  })[scope];

export const scopeName = (scope: ListScope, orgName: string | undefined) => {
  const { label, detail } = scopeLabel(scope, orgName);
  return joined(label, detail);
};

export const listPath = (orgSlug: string, { query, scope, archived }: ListSearch, page = 1) => {
  const params = new URLSearchParams();
  if (query !== undefined) params.set("q", query);
  if (scope !== "direct") params.set("scope", scope);
  if (archived) params.set("archived", "true");
  if (page > 1) params.set("page", String(page));
  return params.size > 0 ? (`${orgPath(orgSlug)}?${params}` as const) : orgPath(orgSlug);
};
