"use client";

import { type ReactNode, useCallback, useState } from "react";

export const ThumbnailImage = ({
  src,
  className,
  fallback,
}: {
  src: string;
  className: string;
  fallback: ReactNode;
}) => {
  const [failedSrc, setFailedSrc] = useState<string>();
  const attach = useCallback(
    (image: HTMLImageElement | null) => {
      // An image that failed before hydration fires no error event React sees.
      if (image?.complete && image.naturalWidth === 0) setFailedSrc(src);
    },
    [src],
  );

  if (src === failedSrc) return <>{fallback}</>;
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
