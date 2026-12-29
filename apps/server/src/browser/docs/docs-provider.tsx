"use client";

import { CSPProvider } from "@base-ui/react/csp-provider";
import { RootProvider } from "fumadocs-ui/provider/waku";
import type { ReactNode } from "react";

import { DocsLink } from "./docs-link.tsx";

export const DocsProvider = ({ children }: { children: ReactNode }) => (
  <CSPProvider disableStyleElements>
    <RootProvider
      components={{ Link: DocsLink }}
      theme={{ enabled: false }}
      search={{ options: { api: "/docs/search" } }}
    >
      {children}
    </RootProvider>
  </CSPProvider>
);
