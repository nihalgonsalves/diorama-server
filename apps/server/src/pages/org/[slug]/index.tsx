import { orgPath } from "@diorama-server/core/orgs/org-paths";
import { getContext } from "hono/context-storage";
import { getCookie } from "hono/cookie";
import type { PageProps } from "waku/router";
import { z } from "zod";

import { IndexList } from "../../../browser/index/index-list.tsx";
import { LibraryGrid } from "../../../browser/index/library-grid.tsx";
import { withVisibleCharacters } from "../../../browser/visible-characters.ts";
import { HomeNav } from "../../../components/home-nav.tsx";
import { OrgPage } from "../../../components/org-page.tsx";
import { signedInPageContext } from "../../../http/page-context.ts";
import { libraryInputSchema } from "../../../shared/library.ts";
import { listLayoutCookie, listLayoutSchema } from "../../../shared/list-layout.ts";
import { scopesIn } from "../../../shared/list-search.ts";
import { statusStyle } from "../../../shared/status.ts";

export default async function IndexPage({ query }: PageProps<"/org/[slug]">) {
  const { appName, principal, data, mcpUrl, respondWith } = signedInPageContext();
  const { orgSlug } = principal;
  const { data: input } = libraryInputSchema.safeParse(
    Object.fromEntries(new URLSearchParams(query)),
  );
  const [listed, org] = await Promise.all([
    input && data.index(principal, input),
    data.orgOf(principal),
  ]);
  const breadcrumb = <HomeNav appName={appName} href={orgPath(orgSlug)} isHome />;
  if (!input || listed?.outcome !== "listed") {
    respondWith(400);
    return (
      <OrgPage title="Library" breadcrumb={breadcrumb}>
        <p className={statusStyle}>Invalid search or page.</p>
      </OrgPage>
    );
  }
  const { library } = listed;
  const { page = 1 } = input;
  const { query: searched, scope, archived = false } = library;
  const orgName = withVisibleCharacters(org.name);
  const scopes = scopesIn(org);
  const offersFirstDiorama =
    page === 1 && (scope === "direct" || scope === "owned") && searched === undefined && !archived;
  const isEmpty = library.dioramas.length + (library.pinned_dioramas?.length ?? 0) === 0;
  const [connectedApps, archivedList, deletedList] =
    offersFirstDiorama && isEmpty
      ? await Promise.all([
          data.connectedApps(principal),
          data.index(principal, { scope, archived: true }),
          data.deleted(principal, {}),
        ])
      : [];
  const hasNothingToFind =
    archivedList?.outcome === "listed" &&
    archivedList.library.dioramas.length === 0 &&
    deletedList?.outcome === "listed" &&
    deletedList.deleted.dioramas.length === 0;
  const at = Temporal.Now.instant().toString();

  return (
    <OrgPage title="Library" breadcrumb={breadcrumb}>
      <IndexList
        orgSlug={orgSlug}
        orgName={orgName}
        scopes={scopes}
        search={{ query: searched, scope, archived }}
        layout={listLayoutSchema.parse(getCookie(getContext(), listLayoutCookie))}
      >
        <LibraryGrid
          orgSlug={orgSlug}
          orgName={orgName}
          scopes={scopes}
          server={{ appName, mcpUrl: mcpUrl.href }}
          input={z.encode(libraryInputSchema, input)}
          page={page}
          rendered={{ data: library, at }}
          offersFirstDiorama={offersFirstDiorama}
          hasNothingToFind={hasNothingToFind}
          renderedApps={connectedApps && { data: connectedApps, at }}
        />
      </IndexList>
    </OrgPage>
  );
}

export const getConfig = async () => ({ render: "dynamic" }) as const;
