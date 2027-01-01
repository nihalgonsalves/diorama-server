import { DocsLayout } from "fumadocs-ui/layouts/docs";
import type { ReactNode } from "react";

import { css } from "#styled-system/css";

import { DocsCrumbs } from "../browser/docs/docs-crumbs.tsx";
import { DocsProvider } from "../browser/docs/docs-provider.tsx";
import { ServerVersion } from "../components/server-version.tsx";
import { pageContext } from "../http/page-context.ts";

import { listedDocsSourceFor } from "./source.ts";

const sidebarFooterStyle = css({
  color: "text-secondary",
  fontSize: "text-xs",
  "& a": { textDecoration: "underline" },
});

export const DocsShell = ({ children }: { children: ReactNode }) => {
  const { appName, orgKind, selfHostingDocsEnabled } = pageContext();
  return (
    <DocsProvider>
      <DocsLayout
        tree={listedDocsSourceFor({ orgKind, selfHostingDocsEnabled }).getPageTree()}
        nav={{ title: appName }}
        sidebar={{ footer: <ServerVersion className={sidebarFooterStyle} /> }}
        slots={{ navTitle: DocsCrumbs }}
        themeSwitch={{ enabled: false }}
      >
        {children}
      </DocsLayout>
    </DocsProvider>
  );
};
