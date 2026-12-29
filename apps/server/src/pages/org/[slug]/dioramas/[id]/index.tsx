import type { PageProps } from "waku/router";

import { ShellPage } from "../../../../../components/shell-page.tsx";

export default function DioramaPage({
  params: { slug, id },
  query,
}: PageProps<"/org/[slug]/dioramas/[id]">) {
  return <ShellPage slug={slug} id={id} query={query} />;
}

export const getConfig = async () => ({ render: "dynamic" }) as const;
