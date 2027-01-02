"use client";

import type { ListScope } from "@diorama-server/core/dioramas/diorama-store";
import { useState } from "react";
import { Link } from "waku/router/client";
import type { z } from "zod";

import type { ConnectedApp } from "../../shared/connected-apps.ts";
import { EmptyList, emptyListStyle } from "../../shared/empty-list.tsx";
import type { Library, libraryInputSchema } from "../../shared/library.ts";
import { everyoneAt, listPath } from "../../shared/list-search.ts";
import type { McpServerInfo } from "../../shared/supported-apps.ts";
import { orpc } from "../api-client.ts";
import { type Rendered, useLiveQuery } from "../live-query.ts";
import { PageLinks } from "../page-links.tsx";

import { AppDioramaGrid } from "./app-diorama-grid.tsx";
import { FirstDiorama } from "./first-diorama.tsx";
import { useHeldList } from "./use-held-list.ts";

export const LibraryGrid = ({
  orgSlug,
  orgName,
  scopes,
  server,
  input,
  page,
  rendered,
  offersFirstDiorama,
  hasNothingToFind,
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
  hasNothingToFind: boolean;
  renderedApps: Rendered<ConnectedApp[]> | undefined;
}) => {
  const { data: library = rendered.data, now } = useLiveQuery(
    orpc.library.watch.experimental_liveOptions({ input }),
    rendered,
  );
  const [filledSinceRender, setFilledSinceRender] = useState<string>();
  const isEmpty = library.dioramas.length + (library.pinned_dioramas?.length ?? 0) === 0;
  if (!isEmpty && filledSinceRender !== rendered.at) setFilledSinceRender(rendered.at);
  const hidesListControls = hasNothingToFind && filledSinceRender !== rendered.at;
  const { shown: shownLibrary, holdFor } = useHeldList(library, rendered.at);
  const { query, scope, archived = false, dioramas, pinned_dioramas, has_next } = shownLibrary;
  const search = { query, scope, archived };
  return (
    <>
      <AppDioramaGrid
        dioramas={dioramas}
        pinned={pinned_dioramas}
        empty={
          page > 1 ? (
            <p className={emptyListStyle}>Nothing on this page.</p>
          ) : offersFirstDiorama ? (
            <div data-hides-list-controls={hidesListControls || undefined}>
              <FirstDiorama server={server} renderedApps={renderedApps}>
                {scopes.includes("everyone") ? (
                  <Link to={listPath(orgSlug, { ...search, scope: "everyone" })}>
                    See what’s shared with {everyoneAt(orgName)}
                  </Link>
                ) : undefined}
              </FirstDiorama>
            </div>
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
        orgSlug={orgSlug}
        holdFor={holdFor}
      />
      <PageLinks page={page} hasNext={has_next} pathOf={(to) => listPath(orgSlug, search, to)} />
    </>
  );
};
