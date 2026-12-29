import { createContentHosts } from "@diorama-server/core/content/content-hosts";
import { sha256Hex } from "@diorama-server/core/crypto/digest";
import { utf8 } from "@diorama-server/core/crypto/encoding";
import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { type McpServer, ResourceTemplate } from "@modelcontextprotocol/server";
import { html as escapedHtml } from "hono/html";

// TODO: use `with { type: "text" }` once Vite supports this
// Perhaps also clean up the import reloader + denylist in vite.config.ts
// The view's single-file build, made by `src/view/build.ts` before the server's.
import builtViewerHtml from "../../build/view/index.html?raw";
import type { Config } from "../config.ts";
import { type ViewDisplayMode, viewDisplayModes } from "../shared/view-display-modes.ts";

import { type EntrypointType, modelOnly, withOpenAiUi } from "./tool-results.ts";

/**
 * Hosts cache views by URI, with the policy they read alongside: each build and each policy gets
 * its own URI, and any URI serves the current view. The display mode a host first shows a view in
 * is a property of its resource, so each mode has its own template.
 */
const viewers = {
  inline: {
    name: "diorama-viewer",
    titleSuffix: "viewer",
    template: "ui://diorama/viewer/{hash}.html",
  },
  fullscreen: {
    name: "diorama-viewer-fullscreen",
    titleSuffix: "viewer, full screen",
    template: "ui://diorama/viewer-fullscreen/{hash}.html",
  },
} satisfies Record<ViewDisplayMode, { name: string; titleSuffix: string; template: string }>;

const shortHash = async (value: string) => (await sha256Hex(utf8.encode(value))).slice(0, 16);

const builtTitle = "<title>Diorama</title>";

/** The view reads the app's name from its document's title. */
const withAppName = async (viewerHtml: string, appName: string) => {
  if (!viewerHtml.includes(builtTitle)) throw new Error(`The view's build has no ${builtTitle}`);
  const title = String(await escapedHtml`<title>${appName}</title>`);
  return viewerHtml.replace(builtTitle, () => title);
};

/** Vite's watcher can't reload the build through `?raw` (plugin-rsc parses it as code), so dev rereads it. */
const readViewerBuild = async () => {
  const { readFile } = await import("node:fs/promises");
  const url = new URL("../../build/view/index.html", import.meta.url);
  try {
    return await readFile(url, "utf8");
  } catch (error) {
    throw new Error(
      `${url.pathname} is missing: run pnpm --filter @diorama-server/server build:view`,
      {
        cause: error,
      },
    );
  }
};

export const createViewer = (config: Config, { reload }: { reload: boolean }) => {
  const policy = (async () => {
    const hosts = createContentHosts(config);
    return {
      domain: `${(await sha256Hex(utf8.encode(config.mcpUrl.href))).slice(0, 32)}.claudemcpcontent.com`,
      csp: {
        resourceDomains: config.viewFontOrigins,
        frameDomains: [hosts.embedOrigin],
      },
      permissions: { clipboardWrite: {} },
      prefersBorder: true,
    };
  })();

  const load = async (viewerHtml: string) => {
    const html = await withAppName(viewerHtml, config.appName);
    const [htmlHash, resolvedPolicy] = await Promise.all([shortHash(html), policy]);
    const resource = async (mode: ViewDisplayMode) => {
      // ChatGPT reads its own key, and without a preference opens every view full screen.
      const meta = withOpenAiUi(resolvedPolicy, {
        availableDisplayModes: viewDisplayModes,
        preferredDisplayMode: mode,
      });
      const hash = await shortHash(`${htmlHash}${JSON.stringify(meta)}`);
      const { name, titleSuffix, template } = viewers[mode];
      return {
        name,
        title: `${config.appName} ${titleSuffix}`,
        template,
        html,
        uri: template.replace("{hash}", hash),
        meta,
      };
    };
    const [inline, fullscreen] = await Promise.all([resource("inline"), resource("fullscreen")]);
    return { inline, fullscreen } satisfies Record<ViewDisplayMode, unknown>;
  };

  let loaded: ReturnType<typeof load> | undefined;
  return async () => {
    if (reload) return load(await readViewerBuild());
    loaded ??= load(builtViewerHtml);
    return loaded;
  };
};

export type ViewerResources = Awaited<ReturnType<ReturnType<typeof createViewer>>>;
type ViewerResource = ViewerResources[ViewDisplayMode];

export const viewerMeta = (
  resource: ViewerResource,
  entrypoints: readonly EntrypointType[] = [],
) => {
  const ui = { resourceUri: resource.uri, ...modelOnly };
  return entrypoints.length === 0
    ? { ui }
    : withOpenAiUi(ui, { entrypoints: entrypoints.map((type) => ({ type })) });
};

export const registerViewerResources = (server: McpServer, viewerResources: ViewerResources) => {
  for (const { name, title, template, ...resource } of Object.values(viewerResources)) {
    server.registerResource(
      name,
      new ResourceTemplate(template, {
        list: () => ({
          resources: [{ uri: resource.uri, name, title, mimeType: RESOURCE_MIME_TYPE }],
        }),
      }),
      { title, mimeType: RESOURCE_MIME_TYPE },
      (uri) => ({
        contents: [
          {
            uri: uri.href,
            mimeType: RESOURCE_MIME_TYPE,
            text: resource.html,
            _meta: resource.meta,
          },
        ],
      }),
    );
  }
};
