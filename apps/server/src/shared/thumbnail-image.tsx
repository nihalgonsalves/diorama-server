"use client";

import { type RefCallback, useCallback, useState } from "react";

import { ThumbnailPlaceholder } from "./diorama-grid.tsx";

export const ThumbnailImage = ({
  src,
  className,
  ref,
}: {
  src: string | undefined;
  className: string;
  ref?: RefCallback<HTMLImageElement> | undefined;
}) => {
  const [failedSrc, setFailedSrc] = useState<string>();
  const attach = useCallback(
    (image: HTMLImageElement | null) => {
      // An image that failed before hydration fires no error event React sees.
      if (src !== undefined && image?.complete && image.naturalWidth === 0) setFailedSrc(src);
      return ref?.(image);
    },
    [src, ref],
  );

  if (src !== undefined && src === failedSrc) return <ThumbnailPlaceholder className={className} />;
  return (
    <img
      ref={attach}
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => {
        setFailedSrc(src);
      }}
      className={className}
    />
  );
};
