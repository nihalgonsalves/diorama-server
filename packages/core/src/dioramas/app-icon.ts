import { contentTypeFor } from "./content-types.ts";
import type { VersionFile } from "./diorama-store.ts";

export const appIconLimits = { maxBytes: 256 * 1024, formats: "PNG or SVG" };

const appIconContentTypes = new Set([contentTypeFor(".png"), contentTypeFor(".svg")]);

export const isAppIcon = ({ contentType, size }: VersionFile) =>
  appIconContentTypes.has(contentType) && size <= appIconLimits.maxBytes;
