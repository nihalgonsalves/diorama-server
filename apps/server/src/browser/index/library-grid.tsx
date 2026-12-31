"use client";

import type { ListScope } from "@diorama-server/core/dioramas/diorama-store";
import { orgSlugIn, viewerPath } from "@diorama-server/core/orgs/org-paths";
import { useState } from "react";
import { Link } from "waku/router/client";
import type { z } from "zod";

import type { ConnectedApp } from "../../shared/connected-apps.ts";
import { DioramaGrid, type ThumbnailProps } from "../../shared/diorama-grid.tsx";
import { EmptyList, emptyListStyle } from "../../shared/empty-list.tsx";
import type { Library, libraryInputSchema } from "../../shared/library.ts";
import { everyoneAt, listPath } from "../../shared/list-search.ts";
import type { McpServerInfo } from "../../shared/supported-apps.ts";
import { ThumbnailImage } from "../../shared/thumbnail-image.tsx";
import { thumbnailPath } from "../../shared/thumbnails.ts";
import { TitleCard } from "../../shared/title-card.tsx";
import { orpc } from "../api-client.ts";
import { AppDioramaMenu } from "../diorama-menu/app-diorama-menu.tsx";
import { type Rendered, useLiveQuery } from "../live-query.ts";
import { PageLinks } from "../page-links.tsx";

import { FirstDiorama } from "./first-diorama.tsx";

const LibraryThumbnail = ({ diorama, className }: ThumbnailProps) => (
  <ThumbnailImage
    src={thumbnailPath(diorama.id, diorama.current_version.id)}
    className={className}
    fallback={<TitleCard diorama={diorama} className={className} />}
  />
);

export const LibraryGrid = ({
  orgSlug,
  orgName,
  scopes,
  server,
  input,
  page,
  rendered,
  offersFirstDiorama,
  renderedApps,
}: {
  orgSlug: string;
  orgName: string;
  scopes: readonly ListScope[];
  server: McpServerInfo;
  input: z.input<typeof libraryInputSchema>;
  page: number;
  rendered: Rendered<Library>;
  offersFirstDiorama: boolean;
  renderedApps: Rendered<ConnectedApp[]> | undefined;
}) => {
  const { data: library = rendered.data, now } = useLiveQuery(
    orpc.library.watch.experimental_liveOptions({ input }),
    rendered,
  );
  // The list stays still behind an open menu or dialog, which would close if its card went away.
  const [held, setHeld] = useState<{ library: Library; renderedAt: string; cardId: string }>();
  const shownLibrary = held?.renderedAt === rendered.at ? held.library : library;
  const { query, scope, archived = false, dioramas, pinned_dioramas, has_next } = shownLibrary;
  const search = { query, scope, archived };
  const orgSlugOf = ({ url }: { url: string }) => orgSlugIn(new URL(url).pathname) ?? orgSlug;
  return (
    <>
      <DioramaGrid
        dioramas={dioramas}
        pinned={pinned_dioramas}
        empty={
          page > 1 ? (
            <p className={emptyListStyle}>Nothing on this page.</p>
          ) : offersFirstDiorama ? (
            <FirstDiorama server={server} renderedApps={renderedApps}>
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
        now={now}
        renderLink={({ diorama, className, children }) => (
          <Link to={viewerPath(orgSlugOf(diorama), diorama.id)} className={className}>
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
            inSpace={diorama.in_space ?? false}
            visibility={diorama.visibility}
            sharedWithYou={diorama.shared_with_you ?? false}
            versionId={diorama.current_version.id}
            title={diorama.title}
            description={diorama.description}
            hasThumbnail={diorama.has_thumbnail}
            pinned={diorama.pinned ?? false}
            archived={diorama.archived ?? false}
            place="index"
            onMenuOrDialogOpenChange={(isOpen) => {
              if (isOpen) setHeld({ library, renderedAt: rendered.at, cardId: diorama.id });
              else setHeld((current) => (current?.cardId === diorama.id ? undefined : current));
            }}
          />
        )}
        Thumbnail={LibraryThumbnail}
      />
      <PageLinks page={page} hasNext={has_next} pathOf={(to) => listPath(orgSlug, search, to)} />
    </>
  );
};
