import { Accordion, Accordions } from "fumadocs-ui/components/accordion";
import { DocsBody, DocsDescription, DocsPage, DocsTitle } from "fumadocs-ui/layouts/docs/page";
import defaultMdxComponents from "fumadocs-ui/mdx";
import type { ComponentProps } from "react";
import { requestNotFound, requestRedirect } from "waku/router/server";

import { css, cx } from "#styled-system/css";
import { flex } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { InstallGuides } from "../browser/docs/install-guides.tsx";
import { VersionsExample } from "../browser/docs/versions-example.tsx";
import { PublicPageHead } from "../components/public-page-head.tsx";
import { pageContext } from "../http/page-context.ts";
import { docsMarkdownPath } from "../shared/docs.ts";
import { documentTitle } from "../shared/document-title.ts";
import { projectSiteUrl } from "../shared/project-site.ts";

import {
  appGuideHeadings,
  AppGuides,
  connectPageAppsHeadingId,
  FileTransferHosts,
  ServerAddress,
  SetupPrompt,
} from "./app-guides.tsx";
import { Example } from "./example.tsx";
import { MarkdownMark } from "./markdown-mark.tsx";
import { Prompt } from "./prompt.tsx";
import {
  ReaderAccessExample,
  ReaderConsentExample,
  ReaderMoveExample,
} from "./reader-examples.tsx";
import { Screenshot } from "./screenshot.tsx";
import {
  type DocsAudience,
  type DocsContentPage,
  findDocsPage,
  resolveDocsHref,
} from "./source.ts";

const styles = {
  header: flex({ align: "start", justify: "space-between", gap: "4" }),
  markdownLink: cx(button({ size: "icon", variant: "ghost" }), css({ flexShrink: "0" })),
  no: css({ color: "text-tertiary" }),
};

const TableCell = ({ children, ...props }: ComponentProps<"td">) => (
  <td {...props}>{children === "No" ? <span className={styles.no}>{children}</span> : children}</td>
);

const docsLinkFor = (page: DocsContentPage, audience: DocsAudience) =>
  function DocsContentLink({ href, ...props }: ComponentProps<"a">) {
    return (
      <defaultMdxComponents.a {...props} href={href && resolveDocsHref(href, page, audience)} />
    );
  };

export const DocsContent = async ({ slugs }: { slugs: string[] }) => {
  const { appName, orgKind, selfHostingDocsEnabled } = pageContext();
  const audience = { orgKind, selfHostingDocsEnabled };
  const found = findDocsPage(slugs, audience);
  if (found.type === "on-project-site") {
    requestRedirect(new URL(found.path, projectSiteUrl));
    return null;
  }
  if (found.type === "not-found") {
    requestNotFound();
    return null;
  }
  const { page } = found;
  const { body: Content, toc } = await page.data.load();
  return (
    <DocsPage
      toc={toc.flatMap((item) =>
        item.url === `#${connectPageAppsHeadingId}` ? [item].concat(appGuideHeadings) : item,
      )}
    >
      <PublicPageHead
        title={documentTitle(page.data.title, appName)}
        description={page.data.description}
        path={page.url}
      />
      <div className={styles.header}>
        <DocsTitle>{page.data.title}</DocsTitle>
        <a
          className={styles.markdownLink}
          href={docsMarkdownPath(page.url)}
          target="_blank"
          rel="noopener"
          aria-label="View as Markdown"
          title="View as Markdown"
        >
          <MarkdownMark />
        </a>
      </div>
      <DocsDescription>{page.data.description}</DocsDescription>
      <DocsBody>
        <Content
          components={{
            ...defaultMdxComponents,
            a: docsLinkFor(page, audience),
            Accordion,
            Accordions,
            AccessExample: ReaderAccessExample,
            AppGuides,
            blockquote: Prompt,
            ConsentExample: ReaderConsentExample,
            Example,
            FileTransferHosts,
            InstallGuides,
            MoveExample: ReaderMoveExample,
            Screenshot,
            ServerAddress,
            SetupPrompt,
            td: TableCell,
            VersionsExample,
          }}
        />
      </DocsBody>
    </DocsPage>
  );
};
