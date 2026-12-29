"use client";

import { Menu } from "@base-ui/react/menu";
import type { ListScope } from "@diorama-server/core/dioramas/diorama-store";
import { deletedPath } from "@diorama-server/core/orgs/org-paths";
import { Trash2 } from "lucide-react";
import { type ReactNode, startTransition, useOptimistic, useState } from "react";
import { useRouter } from "waku/router/client";

import { cx } from "#styled-system/css";

import { DioramaListControls } from "../../shared/diorama-list-controls.tsx";
import { iconStyle } from "../../shared/icon.ts";
import { type ListLayout, listLayoutCookie } from "../../shared/list-layout.ts";
import { listPath, type ListSearch } from "../../shared/list-search.ts";
import { menuStyles } from "../../shared/menu.ts";

import { ListTransition } from "./list-transition.tsx";

const rememberLayout = async (layout: ListLayout) =>
  cookieStore.set({
    name: listLayoutCookie,
    value: layout,
    path: "/",
    sameSite: "lax",
    expires: Temporal.Now.zonedDateTimeISO().add({ years: 1 }).epochMilliseconds,
  });

/**
 * The index's list, `children`, under its controls. A new search shows at once, until the index
 * renders it; a new layout needs nothing from the server, which reads it only for the first paint.
 */
export const IndexList = ({
  orgSlug,
  orgName,
  scopes,
  search: listed,
  layout: initialLayout,
  children,
}: {
  orgSlug: string;
  orgName: string;
  scopes: readonly ListScope[];
  search: ListSearch;
  layout: ListLayout;
  children: ReactNode;
}) => {
  const router = useRouter();
  const [search, setSearch] = useOptimistic(listed);
  const [layout, setLayout] = useState(initialLayout);
  return (
    <>
      <DioramaListControls
        search={search}
        onSearch={(next) => {
          const isOtherTab = next.scope !== listed.scope;
          startTransition(async () => {
            setSearch(next);
            await (isOtherTab ? router.push : router.replace)(listPath(orgSlug, next), {
              scroll: false,
            }).catch(console.error);
          });
        }}
        orgName={orgName}
        scopes={scopes}
        hrefFor={(to) => listPath(orgSlug, to)}
        layout={layout}
        moreItems={
          <Menu.LinkItem
            className={cx(menuStyles.item, menuStyles.linkItem)}
            href={deletedPath(orgSlug)}
          >
            <Trash2 className={iconStyle} />
            Deleted
          </Menu.LinkItem>
        }
        onLayoutChange={(next) => {
          startTransition(() => {
            setLayout(next);
          });
          rememberLayout(next).catch(console.error);
        }}
      />
      <ListTransition layout={layout}>{children}</ListTransition>
    </>
  );
};
