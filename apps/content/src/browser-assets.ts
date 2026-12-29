import { readFile } from "node:fs/promises";

import { contentEndpoints } from "@diorama-server/core/content/content-hosts";
import { sha256Hex } from "@diorama-server/core/crypto/digest";
import { utf8 } from "@diorama-server/core/crypto/encoding";
import { pageStyleLayerOrder, pageStyleLayers } from "@diorama-server/protocol/runtime";

export const assetBuildParam = "v";

const builtFile = async (path: string) => {
  const url = new URL(`../build/${path}`, import.meta.url);
  try {
    return await readFile(url, "utf8");
  } catch (error) {
    throw new Error(`${url.pathname} is missing: run pnpm --filter @diorama-server/content build`, {
      cause: error,
    });
  }
};

const sha256 = async (bytes: Uint8Array<ArrayBuffer>) =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));

const inlineScripts = (html: string) =>
  [
    ...html.matchAll(
      /<script\b(?![^>]*\bsrc=)(?![^>]*type="application\/json")[^>]*>([\s\S]*?)<\/script>/g,
    ),
  ].map((match) => match[1] ?? "");

const inlineScriptHashes = async (html: string) =>
  Promise.all(
    inlineScripts(html).map(
      async (script) => `'sha256-${(await sha256(utf8.encode(script))).toBase64()}'`,
    ),
  );

const themeTokens = async () =>
  readFile(new URL(import.meta.resolve("@diorama-server/design-tokens/theme.css")), "utf8");

const appIconDataUrl = async () => {
  const icon = new URL(import.meta.resolve("@diorama-server/design-tokens/app-icon.png"));
  return `data:image/png;base64,${await readFile(icon, "base64")}`;
};

const readFromDisk = async () => {
  const [frame, runtime, tokens, appIcon] = await Promise.all([
    builtFile("frame/index.html"),
    builtFile("runtime/runtime.v1.js"),
    themeTokens(),
    appIconDataUrl(),
  ]);
  return { frame, runtime, tokens, appIcon };
};

type Sources = Awaited<ReturnType<typeof readFromDisk>>;

const themeCss = (tokens: string) =>
  `${pageStyleLayerOrder}\n@layer ${pageStyleLayers.theme} {\n${tokens}}\n`;

/** Pages name the build, so a page and its subresources always match. */
const asset = async (path: string, text: string, contentType: string) => {
  const bytes = utf8.encode(text);
  const hash = await sha256Hex(bytes);
  const build = hash.slice(0, 16);
  return {
    bytes,
    contentType,
    size: bytes.byteLength,
    etag: `"${hash}"`,
    build,
    src: `${path}?${assetBuildParam}=${build}`,
  };
};

const load = async (readSources: () => Promise<Sources>) => {
  const { frame, runtime, tokens, appIcon } = await readSources();
  const theme = themeCss(tokens);
  const [frameScriptHashes, runtimeAsset, themeAsset] = await Promise.all([
    inlineScriptHashes(frame),
    asset(contentEndpoints.runtime, runtime, "text/javascript; charset=utf-8"),
    asset(contentEndpoints.theme, theme, "text/css; charset=utf-8"),
  ]);
  return {
    frame: { html: frame, inlineScriptHashes: frameScriptHashes },
    runtime: runtimeAsset,
    theme: themeAsset,
    appIcon,
  };
};

type BrowserAssets = Awaited<ReturnType<typeof load>>;

export const createBrowserAssets = ({
  reload,
  readSources = readFromDisk,
}: {
  reload: boolean;
  readSources?: () => Promise<Sources>;
}) => {
  let loaded: Promise<BrowserAssets> | undefined;
  return async () => {
    if (reload) return load(readSources);
    loaded ??= load(readSources);
    return loaded;
  };
};

export type GetBrowserAssets = ReturnType<typeof createBrowserAssets>;
