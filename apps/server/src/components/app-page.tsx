import type { OrgMember } from "@diorama-server/core/auth/principal";
import { orgPath } from "@diorama-server/core/orgs/org-paths";
import type { ComponentProps, ReactNode } from "react";

import { css, cva, cx } from "#styled-system/css";
import { button } from "#styled-system/recipes";

import { accountName } from "../auth/account-name.ts";
import { AppIcon } from "../browser/app-icon.tsx";
import { pageContext } from "../http/page-context.ts";
import { documentTitle } from "../shared/document-title.ts";
import { TopBar } from "../shared/top-bar.tsx";

import { Account } from "./account.tsx";
import { AppFooter } from "./app-footer.tsx";

const styles = {
  page: css({
    display: "flex",
    flexDirection: "column",
    minHeight: "[100dvh]",
    background: "background-primary",
  }),
  home: cx(
    button({ variant: "link" }),
    css({
      gap: "2",
      maxWidth: "full",
      color: "text-primary",
      fontSize: "heading-xs",
      fontWeight: "medium",
    }),
  ),
  nav: css({ display: "flex", minWidth: "0" }),
  truncate: css({ truncate: true }),
  main: cva({
    base: { flexGrow: "1", width: "full", marginInline: "auto", padding: "6" },
    variants: {
      width: {
        wide: { maxWidth: "[72rem]" },
        narrow: { maxWidth: "[35rem]" },
        card: { maxWidth: "[28rem]" },
      },
    },
  }),
  heading: css({
    marginTop: "0",
    marginBottom: "4",
    fontSize: "heading-lg",
    lineHeight: "heading-lg",
    fontWeight: "semibold",
  }),
};

const PageFrame = ({
  title,
  appName,
  isHome = false,
  breadcrumb,
  width = "wide",
  principal,
  footer,
  children,
}: {
  title: string;
  appName: string;
  isHome?: boolean;
  breadcrumb?: ReactNode;
  width?: "wide" | "narrow" | "card";
  principal?: OrgMember | undefined;
  footer?: ReactNode;
  children?: ReactNode;
}) => (
  <div className={styles.page} data-app-page>
    <title>{title}</title>
    <TopBar
      sticky
      start={
        breadcrumb ?? (
          <nav aria-label="Breadcrumb" className={styles.nav}>
            <a
              href={principal ? orgPath(principal.orgSlug) : "/"}
              aria-current={isHome ? "page" : undefined}
              className={styles.home}
            >
              <AppIcon />
              <span className={styles.truncate}>{appName}</span>
            </a>
          </nav>
        )
      }
      end={principal && <Account name={accountName(principal)} />}
    />
    <main className={styles.main({ width })}>{children}</main>
    {footer}
  </div>
);

type AppFrameProps = Omit<ComponentProps<typeof PageFrame>, "appName">;

export const AppFrame = ({ title, ...frame }: AppFrameProps) => {
  const { appName } = pageContext();
  return <PageFrame title={documentTitle(title, appName)} appName={appName} {...frame} />;
};

type HeadedPageProps = Omit<AppFrameProps, "footer"> & { heading: ReactNode };

export const AppPage = ({ heading, children, ...frame }: HeadedPageProps) => (
  <AppFrame footer={<AppFooter />} {...frame}>
    <h1 className={styles.heading}>{heading}</h1>
    {children}
  </AppFrame>
);

/** Waku renders the root at build time, without `APP_NAME`. */
export const UnnamedAppPage = ({ heading, children, ...frame }: HeadedPageProps) => (
  <PageFrame appName="Home" {...frame}>
    <h1 className={styles.heading}>{heading}</h1>
    {children}
  </PageFrame>
);
