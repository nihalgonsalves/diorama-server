import {
  adminActivityPath,
  adminFeedbackPath,
  adminPath,
} from "@diorama-server/core/orgs/org-paths";
import type { ReactNode } from "react";
import { Link } from "waku/router/client";

import { HomeCrumbs } from "../browser/shell/home-crumbs.tsx";
import { signedInPageContext } from "../http/page-context.ts";
import { tabStyles } from "../shared/tabs.ts";

import { OrgPage } from "./org-page.tsx";

const tabs = [
  { tab: "spaces", label: "Spaces", pathOf: adminPath },
  { tab: "activity", label: "Activity", pathOf: adminActivityPath },
  { tab: "feedback", label: "Feedback", pathOf: adminFeedbackPath },
] as const;

export const AdminPage = ({
  tab: current,
  children,
}: {
  tab: (typeof tabs)[number]["tab"];
  children: ReactNode;
}) => {
  const {
    appName,
    feedbackEnabled,
    principal: { orgSlug },
  } = signedInPageContext();
  return (
    <OrgPage
      title="Admin"
      width="medium"
      breadcrumb={<HomeCrumbs appName={appName} orgSlug={orgSlug} title="Admin" />}
    >
      <nav aria-label="Admin">
        <ul className={tabStyles.tabs}>
          {tabs
            .filter(({ tab }) => tab !== "feedback" || feedbackEnabled)
            .map(({ tab, label, pathOf }) => (
              <li key={tab} className={tabStyles.item}>
                <Link
                  to={pathOf(orgSlug)}
                  className={tabStyles.tab}
                  aria-current={tab === current ? "page" : undefined}
                >
                  {label}
                </Link>
              </li>
            ))}
        </ul>
      </nav>
      {children}
    </OrgPage>
  );
};
