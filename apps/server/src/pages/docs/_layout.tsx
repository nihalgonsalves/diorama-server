import "../../docs/docs.css";

import type { ReactNode } from "react";

// Waku imports every route before it renders any page, so the docs' routes import Fumadocs lazily.
export default async function DocsPagesLayout({ children }: { children: ReactNode }) {
  const { DocsShell } = await import("../../docs/docs-shell.tsx");
  return <DocsShell>{children}</DocsShell>;
}

export const getConfig = async () => ({ render: "dynamic" }) as const;
