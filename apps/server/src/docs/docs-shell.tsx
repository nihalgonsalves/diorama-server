import { DocsLayout } from "fumadocs-ui/layouts/docs";
import type { ReactNode } from "react";

import { DocsCrumbs } from "../browser/docs/docs-crumbs.tsx";
import { DocsProvider } from "../browser/docs/docs-provider.tsx";
import { pageContext } from "../http/page-context.ts";

import { listedDocsSourceFor } from "./source.ts";

export const DocsShell = ({ children }: { children: ReactNode }) => {
  const { appName, orgKind, selfHostingDocsEnabled } = pageContext();
  return (
    <DocsProvider>
      <DocsLayout
        tree={listedDocsSourceFor({ orgKind, selfHostingDocsEnabled }).getPageTree()}
        nav={{ title: appName }}
        slots={{ navTitle: DocsCrumbs }}
        themeSwitch={{ enabled: false }}
      >
        {children}
      </DocsLayout>
    </DocsProvider>
  );
};
