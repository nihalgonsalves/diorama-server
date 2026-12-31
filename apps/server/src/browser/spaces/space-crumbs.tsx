"use client";

import { spacesPath } from "@diorama-server/core/orgs/org-paths";
import { Link } from "waku/router/client";

import { HomeCrumbs } from "../shell/home-crumbs.tsx";

export const SpaceCrumbs = ({
  appName,
  orgSlug,
  title,
}: {
  appName: string;
  orgSlug: string;
  title: string;
}) => (
  <HomeCrumbs
    appName={appName}
    orgSlug={orgSlug}
    title={title}
    parent={{
      label: "Spaces",
      render: ({ className, children }) => (
        <Link to={spacesPath(orgSlug)} className={className}>
          {children}
        </Link>
      ),
    }}
  />
);
