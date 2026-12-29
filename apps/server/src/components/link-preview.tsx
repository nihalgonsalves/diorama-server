import { linkPreview, versionedImagePath } from "../assets/app-images.ts";
import { pageContext } from "../http/page-context.ts";

export const LinkPreview = async () => {
  const { appName, publicUrl } = pageContext();
  const image = new URL(await versionedImagePath(linkPreview), publicUrl);
  return (
    <>
      <meta property="og:type" content="website" />
      <meta property="og:title" content={appName} />
      <meta property="og:image" content={image.href} />
      <meta property="og:image:width" content="1200" />
      <meta property="og:image:height" content="630" />
      <meta name="twitter:card" content="summary_large_image" />
    </>
  );
};
