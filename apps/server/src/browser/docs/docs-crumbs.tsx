"use client";

import { useDocsLayout } from "fumadocs-ui/layouts/docs";
import type { ComponentProps } from "react";

import { css, cx } from "#styled-system/css";
import { hstack } from "#styled-system/patterns";

import { docsPath } from "../../shared/docs.ts";
import { focusRing } from "../../shared/focus-ring.ts";
import { AppIcon } from "../app-icon.tsx";

import { DocsLink } from "./docs-link.tsx";

const link = css({
  color: "text-primary",
  _hover: { textDecoration: "underline" },
  _focusVisible: focusRing,
});

const styles = {
  nav: hstack({ gap: "2", minWidth: "0" }),
  home: cx(link, hstack({ gap: "2", minWidth: "0" })),
  appName: css({ truncate: true }),
  separator: css({ color: "text-tertiary", fontWeight: "normal" }),
  docs: link,
};

export const DocsCrumbs = ({ className }: ComponentProps<"a">) => {
  const appName = useDocsLayout().props.nav?.title;
  return (
    <nav aria-label="Breadcrumb" className={cx(className, styles.nav)}>
      <a href="/" className={styles.home}>
        <AppIcon />
        <span className={styles.appName}>
          {typeof appName === "function" ? undefined : appName}
        </span>
      </a>
      <span aria-hidden="true" className={styles.separator}>
        /
      </span>
      <DocsLink href={docsPath} className={styles.docs}>
        Docs
      </DocsLink>
    </nav>
  );
};
