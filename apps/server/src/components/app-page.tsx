import type { OrgMember } from "@diorama-server/core/auth/principal";
import type { ComponentProps, ReactNode } from "react";

import { css, cva } from "#styled-system/css";

import { accountName } from "../auth/account-name.ts";
import { pageContext } from "../http/page-context.ts";
import { Breadcrumb } from "../shared/breadcrumb.tsx";
import { documentTitle } from "../shared/document-title.ts";
import { TopBar } from "../shared/top-bar.tsx";

import { Account } from "./account.tsx";

const styles = {
  page: css({ minHeight: "[100vh]", background: "background-primary" }),
  main: cva({
    base: { marginInline: "auto", padding: "6" },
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
  breadcrumb,
  width = "wide",
  principal,
  children,
}: {
  title: string;
  breadcrumb?: ReactNode;
  width?: "wide" | "narrow" | "card";
  principal?: OrgMember | undefined;
  children?: ReactNode;
}) => (
  <div className={styles.page} data-app-page>
    <title>{title}</title>
    <TopBar start={breadcrumb} end={principal && <Account name={accountName(principal)} />} />
    <main className={styles.main({ width })}>{children}</main>
  </div>
);

export const AppFrame = ({ title, breadcrumb, ...frame }: ComponentProps<typeof PageFrame>) => {
  const { appName } = pageContext();
  return (
    <PageFrame
      title={documentTitle(title, appName)}
      breadcrumb={breadcrumb ?? <Breadcrumb title={appName} />}
      {...frame}
    />
  );
};

type HeadedPageProps = ComponentProps<typeof PageFrame> & { heading: ReactNode };

export const AppPage = ({ heading, children, ...frame }: HeadedPageProps) => (
  <AppFrame {...frame}>
    <h1 className={styles.heading}>{heading}</h1>
    {children}
  </AppFrame>
);

/** Waku renders the root at build time, without `APP_NAME`. */
export const UnnamedAppPage = ({ heading, children, ...frame }: HeadedPageProps) => (
  <PageFrame {...frame}>
    <h1 className={styles.heading}>{heading}</h1>
    {children}
  </PageFrame>
);
