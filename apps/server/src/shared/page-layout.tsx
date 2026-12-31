import type { ComponentProps, ReactNode } from "react";

import { css, cva } from "#styled-system/css";
import { flex } from "#styled-system/patterns";

import { TopBar } from "./top-bar.tsx";

export type PageHeight = "scrolling" | "viewport";

const styles = {
  page: cva({
    base: { display: "flex", flexDirection: "column", background: "background-primary" },
    variants: {
      height: {
        scrolling: { minHeight: "[100dvh]" },
        // Keeps the sticky top bar beneath dialogs, which render outside the page.
        viewport: { height: "[100dvh]", isolation: "isolate" },
      },
    },
  }),
  main: cva({
    base: { flexGrow: "1", width: "full", marginInline: "auto", padding: "6" },
    variants: {
      width: {
        wide: { maxWidth: "[72rem]" },
        medium: { maxWidth: "[43rem]" },
        narrow: { maxWidth: "[35rem]" },
        card: { maxWidth: "[28rem]" },
      },
    },
  }),
  headingLine: flex({
    wrap: "wrap",
    align: "center",
    columnGap: "3",
    rowGap: "1",
    marginBottom: "4",
  }),
  heading: css({
    minWidth: "0",
    margin: "0",
    overflowWrap: "anywhere",
    fontSize: "heading-lg",
    lineHeight: "heading-lg",
    fontWeight: "semibold",
  }),
};

export const PageLayout = ({
  height = "scrolling",
  children,
  ...bar
}: Pick<ComponentProps<typeof TopBar>, "start" | "center" | "end"> & {
  height?: PageHeight;
  children?: ReactNode;
}) => (
  <div className={styles.page({ height })} data-app-page={height === "scrolling" ? "" : undefined}>
    <TopBar sticky {...bar} />
    {children}
  </div>
);

export type MainWidth = "wide" | "medium" | "narrow" | "card";

export const PageMain = ({
  width = "wide",
  children,
}: {
  width?: MainWidth | undefined;
  children?: ReactNode;
}) => <main className={styles.main({ width })}>{children}</main>;

export const PageHeading = ({ tags, children }: { tags?: ReactNode; children: ReactNode }) => (
  <div className={styles.headingLine}>
    <h1 className={styles.heading}>{children}</h1>
    {tags}
  </div>
);
