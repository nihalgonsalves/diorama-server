import type { ReactNode } from "react";

import { css } from "#styled-system/css";
import { flex, hstack } from "#styled-system/patterns";

import illustration from "../assets/diorama.svg?inline";
import { AppIcon } from "../browser/app-icon.tsx";
import { pageContext } from "../http/page-context.ts";
import { documentTitle } from "../shared/document-title.ts";

const styles = {
  page: css({
    display: "grid",
    gridTemplateColumns: "[repeat(2, minmax(0, 1fr))]",
    minHeight: "[100dvh]",
    background: "background-primary",
    _narrow: { gridTemplateColumns: "[minmax(0, 1fr)]" },
  }),
  start: flex({ direction: "column", minWidth: "0", padding: "6" }),
  brand: hstack({ gap: "2", fontWeight: "semibold", overflowWrap: "anywhere" }),
  main: flex({
    direction: "column",
    justify: "center",
    gap: "6",
    flexGrow: "1",
    width: "full",
    maxWidth: "[22rem]",
    marginInline: "auto",
    paddingBlock: "8",
  }),
  brandPanel: css({
    display: "grid",
    placeItems: "center",
    alignContent: "center",
    gap: "6",
    padding: "8",
    background: "background-brand",
    color: "text-on-brand",
    fontSize: "heading-lg",
    lineHeight: "heading-lg",
    fontWeight: "semibold",
    textAlign: "center",
    overflowWrap: "anywhere",
    _narrow: { display: "none" },
  }),
};

export const SignInLayout = ({ title, children }: { title: string; children: ReactNode }) => {
  const { appName } = pageContext();
  return (
    <div className={styles.page}>
      <title>{documentTitle(title, appName)}</title>
      <div className={styles.start}>
        <header className={styles.brand}>
          <AppIcon />
          {appName}
        </header>
        <main className={styles.main}>{children}</main>
      </div>
      <div className={styles.brandPanel} aria-hidden="true">
        <img src={illustration} width="192" height="192" alt="" />
        {appName}
      </div>
    </div>
  );
};
