"use client";

import { orgPath } from "@diorama-server/core/orgs/org-paths";
import type { ComponentProps } from "react";
import { Link } from "waku/router/client";

import { css } from "#styled-system/css";

import { Breadcrumb } from "../../shared/breadcrumb.tsx";
import { AppIcon } from "../app-icon.tsx";

export const HomeCrumbs = ({
  appName,
  orgSlug,
  ...crumbs
}: { appName: string; orgSlug: string } & Omit<ComponentProps<typeof Breadcrumb>, "home">) => (
  <Breadcrumb
    {...crumbs}
    home={{
      label: appName,
      render: ({ className, children }) => (
        <Link to={orgPath(orgSlug)} className={className}>
          <AppIcon className={css({ _narrow: { display: "none" } })} />
          {children}
        </Link>
      ),
    }}
  />
);
