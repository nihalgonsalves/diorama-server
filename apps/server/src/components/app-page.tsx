import type { OrgMember } from "@diorama-server/core/auth/principal";
import { orgPath } from "@diorama-server/core/orgs/org-paths";
import type { ComponentProps, ReactNode } from "react";

import { accountName } from "../auth/account-name.ts";
import { pageContext } from "../http/page-context.ts";
import { documentTitle } from "../shared/document-title.ts";
import { type MainWidth, PageHeading, PageLayout, PageMain } from "../shared/page-layout.tsx";

import { Account } from "./account.tsx";
import { AppFooter } from "./app-footer.tsx";
import { HomeNav } from "./home-nav.tsx";

const PageFrame = ({
  title,
  appName,
  width,
  principal,
  footer,
  children,
}: {
  title: string;
  appName: string;
  width?: MainWidth | undefined;
  principal?: OrgMember | undefined;
  footer?: ReactNode;
  children?: ReactNode;
}) => (
  <PageLayout
    start={<HomeNav appName={appName} href={principal ? orgPath(principal.orgSlug) : "/"} />}
    end={principal && <Account name={accountName(principal)} />}
  >
    <title>{title}</title>
    <PageMain width={width}>{children}</PageMain>
    {footer}
  </PageLayout>
);

type AppFrameProps = Omit<ComponentProps<typeof PageFrame>, "appName">;

export const AppFrame = ({ title, ...frame }: AppFrameProps) => {
  const { appName } = pageContext();
  return <PageFrame title={documentTitle(title, appName)} appName={appName} {...frame} />;
};

type HeadedPageProps = Omit<AppFrameProps, "footer"> & { heading: ReactNode };

export const AppPage = ({ heading, children, ...frame }: HeadedPageProps) => (
  <AppFrame footer={<AppFooter />} {...frame}>
    <PageHeading>{heading}</PageHeading>
    {children}
  </AppFrame>
);

/** Waku renders the root at build time, without `APP_NAME`. */
export const UnnamedAppPage = ({ heading, children, ...frame }: HeadedPageProps) => (
  <PageFrame appName="Home" {...frame}>
    <PageHeading>{heading}</PageHeading>
    {children}
  </PageFrame>
);
