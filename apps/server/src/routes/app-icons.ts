import { type Context, Hono } from "hono";

import {
  type AppImage,
  favicon,
  fullBleedPng,
  fullBleedSvg,
  linkPreview,
  versionedImagePath,
} from "../assets/app-images.ts";
import { manifestPath } from "../assets/paths.ts";
import { themeColors } from "../assets/theme-colors.ts";

const briefCacheControl = "public, max-age=3600";
const immutableCacheControl = "public, max-age=31536000, immutable";

const serveImage = (image: AppImage) => async (c: Context) => {
  const { pathname, search } = new URL(c.req.url);
  const isCurrentVersion = `${pathname}${search}` === (await versionedImagePath(image));
  return c.body(image.bytes, 200, {
    "content-type": image.contentType,
    "cache-control": isCurrentVersion ? immutableCacheControl : briefCacheControl,
  });
};

const manifestFor = async (appName: string) => ({
  name: appName,
  short_name: appName,
  id: "/",
  start_url: "/",
  scope: "/",
  display: "standalone",
  theme_color: themeColors.light,
  icons: [
    {
      src: await versionedImagePath(fullBleedPng),
      sizes: "512x512",
      type: fullBleedPng.contentType,
      purpose: "any maskable",
    },
    {
      src: await versionedImagePath(fullBleedSvg),
      sizes: "any",
      type: fullBleedSvg.contentType,
      purpose: "any maskable",
    },
  ],
});

export const createAppIconRoutes = (appName: string) =>
  new Hono()
    .get(manifestPath, async (c) =>
      c.json(await manifestFor(appName), 200, {
        "content-type": "application/manifest+json",
        "cache-control": briefCacheControl,
      }),
    )
    .get(favicon.path, serveImage(favicon))
    .get(fullBleedPng.path, serveImage(fullBleedPng))
    .get(fullBleedSvg.path, serveImage(fullBleedSvg))
    .get(linkPreview.path, async (c) => {
      c.header("cross-origin-resource-policy", "cross-origin");
      return serveImage(linkPreview)(c);
    });
