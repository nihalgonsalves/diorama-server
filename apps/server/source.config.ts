import { defineConfig } from "fumadocs-mdx/config";

export default defineConfig({
  mdxOptions: {
    rehypeCodeOptions: {
      fallbackLanguage: "text",
      themes: {
        light: {
          id: "design-tokens",
          name: "Design tokens",
          appearance: "light",
          cssVariables: {
            prefix: "--color-text-",
            defaults: { foreground: "var(--color-text-primary)" },
          },
          style: {
            "editor.foreground": "primary",
            syntax: {
              comment: "secondary",
              keyword: "danger",
              operator: "danger",
              preproc: "danger",
              tag: "danger",
              selector: "danger",
              string: "success",
              "text.literal": "success",
              function: "warning",
              boolean: "info",
              constant: "info",
              number: "info",
              enum: "info",
              variant: "info",
              attribute: "info",
              property: "info",
              type: "info",
              constructor: "info",
            },
          },
        },
      },
    },
  },
});
