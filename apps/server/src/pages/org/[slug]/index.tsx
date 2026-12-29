import { orgPath, orgSlugIn, viewerPath } from "@diorama-server/core/orgs/org-paths";
import { getContext } from "hono/context-storage";
import { getCookie } from "hono/cookie";
import type { PageProps } from "waku/router";
import { Link } from "waku/router/client";

import { AppDioramaMenu } from "../../../browser/diorama-menu/app-diorama-menu.tsx";
import { FirstDiorama } from "../../../browser/index/first-diorama.tsx";
import { IndexList } from "../../../browser/index/index-list.tsx";
import { withVisibleCharacters } from "../../../browser/visible-characters.ts";
import { HomeNav } from "../../../components/home-nav.tsx";
import { OrgPage } from "../../../components/org-page.tsx";
import { signedInPageContext } from "../../../http/page-context.ts";
import { connectedAppNames } from "../../../shared/connected-apps.ts";
import { DioramaGrid, nextPageHref, type ThumbnailProps } from "../../../shared/diorama-grid.tsx";
import { EmptyList } from "../../../shared/empty-list.tsx";
import { listLayoutCookie, listLayoutSchema } from "../../../shared/list-layout.ts";
import { everyoneAt, listPath, scopesIn } from "../../../shared/list-search.ts";
import { statusStyle } from "../../../shared/status.ts";
import { ThumbnailImage } from "../../../shared/thumbnail-image.tsx";
import { thumbnailPath } from "../../../shared/thumbnails.ts";
import { TitleCard } from "../../../shared/title-card.tsx";

const IndexThumbnail = ({ diorama, className }: ThumbnailProps) => (
  <ThumbnailImage
    src={thumbnailPath(diorama.id, diorama.current_version.id)}
    className={className}
    fallback={<TitleCard diorama={diorama} className={className} />}
  />
);

export default async function IndexPage({ query }: PageProps<"/org/[slug]">) {
  const { appName, principal, data, mcpUrl, respondWith } = signedInPageContext();
  const { orgSlug } = principal;
  const orgSlugOf = ({ url }: { url: string }) => orgSlugIn(new URL(url).pathname) ?? orgSlug;
  const [listed, org] = await Promise.all([data.index(principal, query), data.orgOf(principal)]);
  const orgName = withVisibleCharacters(org.name);
  const scopes = scopesIn(org);
  const breadcrumb = <HomeNav appName={appName} href={orgPath(orgSlug)} isHome />;
  if (listed.outcome === "invalid") {
    respondWith(400);
    return (
      <OrgPage title="Library" breadcrumb={breadcrumb}>
        <p className={statusStyle}>Invalid search or page.</p>
      </OrgPage>
    );
  }
  const { query: searched, scope, archived } = listed;
  const search = { query: searched, scope, archived };
  const isFirstPage = !new URLSearchParams(query).has("cursor");
  const showsFirstDiorama =
    isFirstPage &&
    (scope === "direct" || scope === "owned") &&
    searched === undefined &&
    !archived &&
    listed.dioramas.length === 0 &&
    (listed.pinned ?? []).length === 0;
  const connectedApps = showsFirstDiorama ? await data.connectedApps(principal) : [];
  const layout = listLayoutSchema.parse(getCookie(getContext(), listLayoutCookie));

  return (
    <OrgPage title="Library" breadcrumb={breadcrumb}>
      <IndexList
        orgSlug={orgSlug}
        orgName={orgName}
        scopes={scopes}
        search={search}
        layout={layout}
      >
        <DioramaGrid
          dioramas={listed.dioramas}
          pinned={listed.pinned}
          empty={
            showsFirstDiorama ? (
              <FirstDiorama
                server={{ appName, mcpUrl: mcpUrl.href }}
                scope={scope}
                connectedApps={connectedAppNames(connectedApps)}
              >
                {scopes.includes("everyone") ? (
                  <Link to={listPath(orgSlug, { ...search, scope: "everyone" })}>
                    See what’s shared with {everyoneAt(orgName)}
                  </Link>
                ) : undefined}
              </FirstDiorama>
            ) : (
              <EmptyList
                search={search}
                scopes={scopes}
                orgName={orgName}
                renderSearch={({ search: to, className, children }) => (
                  <Link to={listPath(orgSlug, to)} className={className}>
                    {children}
                  </Link>
                )}
              />
            )
          }
          nextCursor={listed.nextCursor}
          now={Temporal.Now.instant()}
          renderLink={({ to, className, children }) => (
            <Link
              to={
                "diorama" in to
                  ? viewerPath(orgSlugOf(to.diorama), to.diorama.id)
                  : nextPageHref(to.cursor)
              }
              className={className}
            >
              {children}
            </Link>
          )}

          renderMenu={(diorama) => (
            <AppDioramaMenu
              orgSlug={orgSlugOf(diorama)}
              homeOrgSlug={orgSlug}
              id={diorama.id}
              role={diorama.role}
              owner={diorama.owner}
              visibility={diorama.visibility}
              sharedWithYou={diorama.shared_with_you ?? false}
              versionId={diorama.current_version.id}
              title={diorama.title}
              description={diorama.description}
              hasThumbnail={diorama.has_thumbnail}
              pinned={diorama.pinned ?? false}
              archived={diorama.archived ?? false}
              place="index"
            />
          )}
          Thumbnail={IndexThumbnail}
        />
      </IndexList>
    </OrgPage>
  );
}

export const getConfig = async () => ({ render: "dynamic" }) as const;
