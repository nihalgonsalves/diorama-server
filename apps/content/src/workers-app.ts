import { createContentReader } from "@diorama-server/core/content/content-access";
import appIcon from "@diorama-server/design-tokens/app-icon.png?inline";
import tokens from "@diorama-server/design-tokens/theme.css?raw";
import { configureServerLogging } from "@diorama-server/logging/configure-logging";
import {
  createR2FileStore,
  type FileBindings,
} from "@diorama-server/storage-cloudflare/file-store";
import {
  createCloudflareStores,
  type StorageBindings,
} from "@diorama-server/storage-cloudflare/stores";

import frame from "../build/frame/index.html?raw";
import runtime from "../build/runtime/runtime.v1.js?raw";

import { createContentApp } from "./app.ts";
import { createBrowserAssets } from "./browser-assets.ts";
import { parseConfig } from "./config.ts";
import { createGrantCookieSealer } from "./grant-cookie.ts";
import type { RequestLimiter } from "./request-limiter.ts";

type ContentBindings = StorageBindings & FileBindings & { CONTENT_RATE_LIMIT: RequestLimiter };
type WaitingContext = { waitUntil: (work: Promise<unknown>) => void };

const start = (env: ContentBindings) => {
  const config = parseConfig(env);
  configureServerLogging(config.nodeEnv, []);
  const { content, data, changes } = createCloudflareStores(env);
  return createContentApp({
    config,
    reader: createContentReader({ content, files: createR2FileStore(env) }),
    grants: createGrantCookieSealer(config.contentSecrets),
    browserAssets: createBrowserAssets({
      reload: false,
      readSources: async () => ({ frame, runtime, tokens, appIcon }),
    }),
    data,
    changes,
    healthChecks: {},
    requestLimiter: env.CONTENT_RATE_LIMIT,
  });
};

let app: ReturnType<typeof start> | undefined;

export default {
  fetch: async (request: Request, env: ContentBindings, ctx: WaitingContext) => {
    app ??= start(env);
    const response = Promise.resolve(app.fetch(request));
    // Without this, Cloudflare stops a request partway when its client leaves.
    ctx.waitUntil(response);
    return response;
  },
};
