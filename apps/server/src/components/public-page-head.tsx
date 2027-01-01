import { pageContext } from "../http/page-context.ts";

import { LinkPreview } from "./link-preview.tsx";

export const PublicPageHead = ({
  title,
  description,
  path,
}: {
  title: string;
  description: string;
  path: string;
}) => {
  const { href } = new URL(path, pageContext().publicUrl);
  return (
    <>
      <title>{title}</title>
      <meta name="description" content={description} />
      <link rel="canonical" href={href} />
      <meta property="og:description" content={description} />
      <meta property="og:url" content={href} />
      <LinkPreview title={title} />
    </>
  );
};
