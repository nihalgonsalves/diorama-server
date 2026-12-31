"use client";

import type { ListScope } from "@diorama-server/core/dioramas/diorama-store";
import { spacesPath } from "@diorama-server/core/orgs/org-paths";
import { startTransition } from "react";
import { Link, useRouter } from "waku/router/client";

import { listPath } from "../../shared/list-search.ts";
import { ScopeTabs } from "../../shared/scope-tabs.tsx";
import { tabStyles } from "../../shared/tabs.ts";

export const SpacesTab = ({
  orgSlug,
  isCurrent = false,
}: {
  orgSlug: string;
  isCurrent?: boolean;
}) => (
  <li className={tabStyles.item}>
    <Link
      to={spacesPath(orgSlug)}
      className={tabStyles.tab}
      aria-current={isCurrent ? "page" : undefined}
    >
      Spaces
    </Link>
  </li>
);

export const SpacesPageTabs = ({
  orgSlug,
  orgName,
  scopes,
}: {
  orgSlug: string;
  orgName: string;
  scopes: readonly ListScope[];
}) => {
  const router = useRouter();
  const pathOf = (scope: ListScope) =>
    listPath(orgSlug, { query: undefined, scope, archived: false });
  return (
    <ScopeTabs
      scope={undefined}
      scopes={scopes}
      orgName={orgName}
      hrefFor={pathOf}
      onPick={(scope) => {
        startTransition(async () => {
          await router.push(pathOf(scope)).catch(console.error);
        });
      }}
      moreTabs={<SpacesTab orgSlug={orgSlug} isCurrent />}
    />
  );
};
