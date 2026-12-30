import type { TypeId } from "@diorama-server/core/type-ids";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { useCallback, useState } from "react";

import type { ThumbnailProps } from "../../shared/diorama-grid.tsx";
import { dioramaThumbnailSchema } from "../../shared/diorama-tools.ts";
import { ThumbnailImage } from "../../shared/thumbnail-image.tsx";
import { TitleCard } from "../../shared/title-card.tsx";

import { callTool } from "./app.ts";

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

/** The view has no session on the app origin, so thumbnails come through a tool once the card is near. */
export const Thumbnail = ({ diorama, className }: ThumbnailProps) => {
  const [near, setNear] = useState(false);
  const thumbnail = useQuery({
    ...thumbnailOptions(diorama.id, diorama.current_version.id),
    enabled: near,
  });

  const observeNear = useCallback((image: HTMLImageElement | null) => {
    if (!image) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some(({ isIntersecting }) => isIntersecting)) return;
        observer.disconnect();
        setNear(true);
      },
      { rootMargin: "200px" },
    );
    observer.observe(image);
    return () => {
      observer.disconnect();
    };
  }, []);

  const titleCard = <TitleCard diorama={diorama} className={className} />;
  if (thumbnail.isError) return titleCard;
  return (
    <ThumbnailImage
      ref={observeNear}
      src={thumbnail.data}
      className={className}
      fallback={titleCard}
    />
  );
};
