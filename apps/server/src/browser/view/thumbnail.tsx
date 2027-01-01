import type { TypeId } from "@diorama-server/core/type-ids";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { useCallback, useState } from "react";

import { type DioramaSummary, dioramaThumbnailSchema } from "../../shared/diorama-tools.ts";
import { ThumbnailImage } from "../../shared/thumbnail-image.tsx";
import { TitleCard } from "../../shared/title-card.tsx";

import { callTool } from "./app.ts";
import { skeletonStyle } from "./skeleton.ts";

const thumbnailGcTime = Temporal.Duration.from({ minutes: 5 });

const thumbnailOptions = (dioramaId: TypeId<"dio">, versionId: TypeId<"ver">) =>
  queryOptions({
    queryKey: ["diorama_thumbnail", versionId],
    queryFn: async () => {
      const thumbnail = dioramaThumbnailSchema.parse(
        await callTool("get_diorama_thumbnail", {
          diorama_id: dioramaId,
          version_id: versionId,
        }),
      );
      return `data:${thumbnail.content_type};base64,${thumbnail.data}`;
    },
    // Versions never change; images no card shows are let go after a while.
    staleTime: Infinity,
    gcTime: thumbnailGcTime.total("milliseconds"),
    retry: false,
  });

export type PicturedDiorama = Pick<DioramaSummary, "id" | "title" | "description"> & {
  current_version: Pick<DioramaSummary["current_version"], "id">;
};

/** The view has no session on the app origin, so thumbnails come through a tool once the card is near. */
export const Thumbnail = ({
  diorama,
  className,
}: {
  diorama: PicturedDiorama;
  className: string;
}) => {
  const [near, setNear] = useState(false);
  const thumbnail = useQuery({
    ...thumbnailOptions(diorama.id, diorama.current_version.id),
    enabled: near,
  });

  const observeNear = useCallback((element: HTMLElement | null) => {
    if (!element) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some(({ isIntersecting }) => isIntersecting)) return;
        observer.disconnect();
        setNear(true);
      },
      { rootMargin: "200px" },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);

  const titleCard = <TitleCard diorama={diorama} className={className} />;
  if (thumbnail.isError) return titleCard;
  if (thumbnail.data === undefined) {
    return (
      <span ref={observeNear} className={className} aria-hidden="true">
        <span className={skeletonStyle} />
      </span>
    );
  }
  return <ThumbnailImage src={thumbnail.data} className={className} fallback={titleCard} />;
};
