import "@diorama-server/design-tokens/tokens.css";
import "../styles/panda.css";

import type { ReactNode } from "react";

import { favicon, fullBleedPng, versionedImagePath } from "../assets/app-images.ts";
import cube from "../assets/cube.svg?inline";
import { manifestPath } from "../assets/paths.ts";
import { themeColors } from "../assets/theme-colors.ts";
import { PageErrorBoundary, ReloadButton } from "../browser/page-error-boundary.tsx";
import { QueryProvider } from "../browser/query-provider.tsx";
import { Toasts } from "../browser/toasts.tsx";
import { UnnamedAppPage } from "../components/app-page.tsx";

const loadFailed = "This page couldn't be loaded";

export default async function Root({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta
          name="theme-color"
          content={themeColors.light}
          media="(prefers-color-scheme: light)"
        />
        <meta name="theme-color" content={themeColors.dark} media="(prefers-color-scheme: dark)" />
        <link
          rel="icon"
          href={await versionedImagePath(favicon)}
          type="image/png"
          sizes="512x512"
        />
        <link rel="icon" href={cube} type="image/svg+xml" sizes="any" />
        <link
          rel="apple-touch-icon"
          href={await versionedImagePath(fullBleedPng)}
          sizes="512x512"
        />
        <link rel="manifest" href={manifestPath} />
      </head>
      <body>
        <QueryProvider>
          <PageErrorBoundary
            fallback={
              <UnnamedAppPage title={loadFailed} heading={loadFailed}>
                <p>Check your connection, then reload the page.</p>
                <ReloadButton />
              </UnnamedAppPage>
            }
          >
            {children}
          </PageErrorBoundary>
        </QueryProvider>
        <Toasts />
      </body>
    </html>
  );
}
