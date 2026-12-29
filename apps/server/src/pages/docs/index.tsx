export default async function DocsIndexPage() {
  const { DocsContent } = await import("../../docs/docs-content.tsx");
  return <DocsContent slugs={[]} />;
}

export const getConfig = async () => ({ render: "dynamic" }) as const;
