import type { PageProps } from "waku/router";

import { ShellPage } from "../../../../../components/shell-page.tsx";

export default function VersionPage({
  params: { slug, id, versionId },
  query,
}: PageProps<"/org/[slug]/dioramas/[id]/[versionId]">) {
  return <ShellPage slug={slug} id={id} versionId={versionId} query={query} />;
}

export const getConfig = async () => ({ render: "dynamic" }) as const;
