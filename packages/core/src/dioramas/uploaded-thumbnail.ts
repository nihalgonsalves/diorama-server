import { sha256Hex } from "../crypto/digest.ts";

export type ThumbnailChange =
  | { type: "remove" }
  | { type: "replace"; jpeg: Uint8Array<ArrayBuffer> };

export const isJpeg = (bytes: Uint8Array) => bytes.subarray(0, 3).toHex() === "ffd8ff";

export const uploadedThumbnailPath = async (jpeg: Uint8Array<ArrayBuffer>) =>
  `og-image-${(await sha256Hex(jpeg)).slice(0, 16)}.jpg`;

export const isUploadedThumbnail = (path: string) => /^og-image-[0-9a-f]{16}\.jpg$/.test(path);
