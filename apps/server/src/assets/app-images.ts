import { sha256Hex } from "@diorama-server/core/crypto/digest";
import { utf8 } from "@diorama-server/core/crypto/encoding";
import fullBleedPngDataUrl from "@diorama-server/design-tokens/app-icon.png?inline";
import fullBleedSvgText from "@diorama-server/design-tokens/app-icon.svg?raw";

import faviconDataUrl from "./icon.png?inline";
import linkPreviewDataUrl from "./link-preview.png?inline";
import {
  faviconPath,
  fullBleedPngIconPath,
  fullBleedSvgIconPath,
  linkPreviewImagePath,
} from "./paths.ts";

export type AppImage = { path: string; contentType: string; bytes: Uint8Array<ArrayBuffer> };

const png = (path: string, dataUrl: string): AppImage => ({
  path,
  contentType: "image/png",
  bytes: Uint8Array.fromBase64(dataUrl.slice("data:image/png;base64,".length)),
});

export const favicon = png(faviconPath, faviconDataUrl);
export const fullBleedPng = png(fullBleedPngIconPath, fullBleedPngDataUrl);
export const fullBleedSvg: AppImage = {
  path: fullBleedSvgIconPath,
  contentType: "image/svg+xml",
  bytes: utf8.encode(fullBleedSvgText),
};
export const linkPreview = png(linkPreviewImagePath, linkPreviewDataUrl);

export const versionedImagePath = async ({ path, bytes }: AppImage) =>
  `${path}?v=${(await sha256Hex(bytes)).slice(0, 16)}`;
