import { DocsLayout } from "fumadocs-ui/layouts/docs";
import type { ReactNode } from "react";

import { AppIcon } from "../browser/app-icon.tsx";
import { DocsProvider } from "../browser/docs/docs-provider.tsx";
import { pageContext } from "../http/page-context.ts";
import { docsPath } from "../shared/docs.ts";

import { listedDocsSourceFor } from "./source.ts";

export const DocsShell = ({ children }: { children: ReactNode }) => {
  const { appName, orgKind, selfHostingDocsEnabled } = pageContext();
  return (
    <DocsProvider>
      <DocsLayout
        tree={listedDocsSourceFor({ orgKind, selfHostingDocsEnabled }).getPageTree()}
        nav={{
          title: (
            <>
              <AppIcon />
              {`${appName} docs`}
            </>
          ),
          url: docsPath,
        }}
        themeSwitch={{ enabled: false }}
      >
        {children}
      </DocsLayout>
    </DocsProvider>
  );
};
