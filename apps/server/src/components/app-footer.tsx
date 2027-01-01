import type { ReactNode } from "react";

import { cx } from "#styled-system/css";
import { flex } from "#styled-system/patterns";

import { pageContext } from "../http/page-context.ts";
import { docsPath } from "../shared/docs.ts";
import { repositoryUrl } from "../shared/repository.ts";

import { ServerVersion } from "./server-version.tsx";

const footerStyle = flex({
  wrap: "wrap",
  justify: "center",
  columnGap: "6",
  rowGap: "2",
  padding: "6",
  color: "text-secondary",
});

export const AppFooter = ({
  className,
  children,
}: {
  className?: string;
  children?: ReactNode;
}) => {
  const { sourceUrl, privacyUrl, termsUrl, legalNoticeUrl } = pageContext();
  return (
    <footer className={cx(footerStyle, className)}>
      <a href={docsPath}>Docs</a>
      <a href={sourceUrl}>Source code</a>
      <a href={`${repositoryUrl}/issues`}>Report a problem</a>
      {privacyUrl !== undefined && <a href={privacyUrl}>Privacy</a>}
      {termsUrl !== undefined && <a href={termsUrl}>Terms</a>}
      {legalNoticeUrl !== undefined && <a href={legalNoticeUrl}>Legal notice</a>}
      {children}
      <ServerVersion />
    </footer>
  );
};
