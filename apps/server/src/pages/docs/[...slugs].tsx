import type { PageProps } from "waku/router";

export default async function DocsContentPage({ params }: PageProps<"/docs/[...slugs]">) {
  const { DocsContent } = await import("../../docs/docs-content.tsx");
  return <DocsContent slugs={params.slugs} />;
}

export const getConfig = async () => ({ render: "dynamic" }) as const;
