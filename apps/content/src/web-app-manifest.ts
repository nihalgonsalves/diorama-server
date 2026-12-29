import type { ContentReader } from "@diorama-server/core/content/content-access";
import { sha256Hex } from "@diorama-server/core/crypto/digest";
import { utf8 } from "@diorama-server/core/crypto/encoding";
import type { Context } from "hono";

import type { GetBrowserAssets } from "./browser-assets.ts";
import { serveBody } from "./serve.ts";

type InstallableApp = NonNullable<Awaited<ReturnType<ContentReader["installableApp"]>>>;

export const serveWebAppManifest = async (
  c: Context,
  { name, settings, icon }: InstallableApp,
  browserAssets: GetBrowserAssets,
) => {
  // iOS requests an icon's URL without cookies, so the icon is inline.
  const appIcon = icon
    ? {
        src: `data:${icon.contentType};base64,${icon.bytes.toBase64()}`,
        sizes: "any",
        type: icon.contentType,
      }
    : { src: (await browserAssets()).appIcon, sizes: "512x512", type: "image/png" };
  const manifest = utf8.encode(
    JSON.stringify({
      name,
      short_name: settings?.short_name,
      id: "/",
      start_url: "/",
      scope: "/",
      display: settings?.display ?? "standalone",
      theme_color: settings?.theme_color,
      icons: [{ ...appIcon, purpose: "any maskable" }],
    }),
  );
  return serveBody(c, {
    etag: `"${await sha256Hex(manifest)}"`,
    contentType: "application/manifest+json",
    size: manifest.byteLength,
    openBody: async () => manifest,
  });
};
