"use client";

import type { TypeId } from "@diorama-server/core/type-ids";
import { Link } from "waku/router/client";
import type { z } from "zod";

import { EmptyList, emptyListStyle } from "../../shared/empty-list.tsx";
import type { SpaceLibrary, spaceLibraryQuerySchema } from "../../shared/library.ts";
import { spaceListPath } from "../../shared/list-search.ts";
import { isNotFound, orpc } from "../api-client.ts";
import { AppDioramaGrid } from "../index/app-diorama-grid.tsx";
import { useHeldList } from "../index/use-held-list.ts";
import { type Rendered, useLiveQuery } from "../live-query.ts";
import { PageLinks } from "../page-links.tsx";

export const SpaceGrid = ({
  orgSlug,
  space,
  input,
  page,
  rendered,
}: {
  orgSlug: string;
  space: { id: TypeId<"spc">; name: string };
  input: z.input<typeof spaceLibraryQuerySchema>;
  page: number;
  rendered: Rendered<SpaceLibrary>;
}) => {
  const {
    data: library = rendered.data,
    error,
    now,
  } = useLiveQuery(
    orpc.library.watchSpace.experimental_liveOptions({ input: { ...input, space_id: space.id } }),
    rendered,
  );
  const { shown, holdFor } = useHeldList(library, rendered.at);
  const { query, archived = false, dioramas, has_next: hasNext } = shown;
  if (isNotFound(error))
    return <p className={emptyListStyle}>You can’t use this space any more.</p>;
  return (
    <>
      <AppDioramaGrid
        orgSlug={orgSlug}
        hasSpaces
        dioramas={dioramas}
        showOwners={false}
        now={now}
        holdFor={holdFor}
        empty={
          page > 1 ? (
            <p className={emptyListStyle}>Nothing on this page.</p>
          ) : (
            <EmptyList
              search={{ query, archived, scope: "direct" }}
              scopes={[]}
              spaceName={space.name}
              renderSearch={({ search, className, children }) => (
                <Link to={spaceListPath(orgSlug, space.id, search)} className={className}>
                  {children}
                </Link>
              )}
            />
          )
        }
      />
      <PageLinks
        page={page}
        hasNext={hasNext}
        pathOf={(to) => spaceListPath(orgSlug, space.id, { query, archived }, to)}
      />
    </>
  );
};
