import { defineConfig } from "@pandacss/dev";

import appConfig from "./panda.config.ts";

export default defineConfig({
  ...appConfig,
  exclude: [],
  globalCss: {
    ...appConfig.globalCss,
    // Other views grow to fit their content and menus. Until the host resizes them, a scrollbar
    // would narrow the content for a moment.
    ":root:not([data-fixed-height])": { "--menu-max-height": "none", scrollbarWidth: "none" },
    ":root[data-fixed-height], :root[data-fixed-height] :is(body, #root)": { height: "full" },
  },
  include: ["./src/browser/**/*.{ts,tsx}", "./src/shared/**/*.{ts,tsx}"],
});
