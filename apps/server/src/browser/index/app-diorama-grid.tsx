import { orgSlugIn, viewerPath } from "@diorama-server/core/orgs/org-paths";
import type { ComponentProps } from "react";
import { Link } from "waku/router/client";

import { DioramaGrid, type ThumbnailProps } from "../../shared/diorama-grid.tsx";
import { ThumbnailImage } from "../../shared/thumbnail-image.tsx";
import { thumbnailPath } from "../../shared/thumbnails.ts";
import { TitleCard } from "../../shared/title-card.tsx";
import { AppDioramaMenu } from "../diorama-menu/app-diorama-menu.tsx";

import type { HoldFor } from "./use-held-list.ts";

const LibraryThumbnail = ({ diorama, className }: ThumbnailProps) => (
  <ThumbnailImage
    src={thumbnailPath(diorama.id, diorama.current_version.id)}
    className={className}
    fallback={<TitleCard diorama={diorama} className={className} />}
  />
);

export const AppDioramaGrid = ({
  orgSlug,
  hasSpaces,
  holdFor,
  ...grid
}: Pick<
  ComponentProps<typeof DioramaGrid>,
  "dioramas" | "pinned" | "showOwners" | "empty" | "now"
> & {
  orgSlug: string;
  hasSpaces: boolean;
  holdFor: HoldFor;
}) => {
  const orgSlugOf = ({ url }: { url: string }) => orgSlugIn(new URL(url).pathname) ?? orgSlug;
  return (
    <DioramaGrid
      {...grid}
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
          hasSpaces={hasSpaces}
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
            holdFor(diorama.id, isOpen);
          }}
        />
      )}
      Thumbnail={LibraryThumbnail}
    />
  );
};
