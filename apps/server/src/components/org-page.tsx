import type { ReactNode } from "react";

import { accountName } from "../auth/account-name.ts";
import { OrgFrame } from "../browser/shell/org-frame.tsx";
import { signedInPageContext } from "../http/page-context.ts";
import { documentTitle } from "../shared/document-title.ts";
import { type MainWidth, PageHeading, PageMain } from "../shared/page-layout.tsx";

import { Account } from "./account.tsx";
import { AppFooter } from "./app-footer.tsx";

export const OrgPage = ({
  title,
  tags,
  breadcrumb,
  width,
  children,
}: {
  title: string;
  tags?: ReactNode;
  breadcrumb: ReactNode;
  width?: MainWidth;
  children: ReactNode;
}) => {
  const { appName, principal } = signedInPageContext();
  return (
    <OrgFrame
      height="scrolling"
      breadcrumb={breadcrumb}
      account={<Account name={accountName(principal)} />}
    >
      <title>{documentTitle(title, appName)}</title>
      <PageMain width={width}>
        <PageHeading tags={tags}>{title}</PageHeading>
        {children}
      </PageMain>
      <AppFooter />
    </OrgFrame>
  );
};
