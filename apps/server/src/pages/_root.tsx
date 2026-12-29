import "@diorama-server/design-tokens/tokens.css";
import "../styles/panda.css";

import type { ReactNode } from "react";

import { PageErrorBoundary, ReloadButton } from "../browser/page-error-boundary.tsx";
import { QueryProvider } from "../browser/query-provider.tsx";
import { Toasts } from "../browser/toasts.tsx";
import { UnnamedAppPage } from "../components/app-page.tsx";

const loadFailed = "This page couldn't be loaded";

export default function Root({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <link rel="icon" href="data:," />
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
