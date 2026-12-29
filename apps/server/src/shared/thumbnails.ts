import type { TypeId } from "@diorama-server/core/type-ids";

export const thumbnailPrefix = "/thumbnails/";

export const thumbnailRoute = `${thumbnailPrefix}:dioramaId/:versionId`;

/** A version's own URL, so a new version's thumbnail never comes from the browser's cache. */
export const thumbnailPath = (dioramaId: TypeId<"dio">, versionId: TypeId<"ver">) =>
  `${thumbnailPrefix}${dioramaId}/${versionId}`;
