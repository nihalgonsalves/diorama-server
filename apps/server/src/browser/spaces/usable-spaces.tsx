"use client";

import { spacePath } from "@diorama-server/core/orgs/org-paths";
import { Plus } from "lucide-react";
import { useState } from "react";
import { Link, useRouter } from "waku/router/client";

import { css } from "#styled-system/css";
import { button } from "#styled-system/recipes";

import { iconStyle } from "../../shared/icon.ts";
import type { SpaceList } from "../../shared/spaces.ts";
import { useIsHydrated } from "../../shared/use-is-hydrated.ts";
import { notify } from "../toasts.tsx";

import { type ShownOrg, SpaceDialog } from "./space-dialog.tsx";
import { SpaceRows } from "./space-rows.tsx";

const actionsStyle = css({ display: "flex", justifyContent: "flex-end", marginBottom: "4" });

export const UsableSpaces = ({
  org,
  orgSlug,
  list,
}: {
  org: ShownOrg;
  orgSlug: string;
  list: SpaceList;
}) => {
  const router = useRouter();
  const isHydrated = useIsHydrated();
  const [isCreating, setIsCreating] = useState(false);
  return (
    <>
      <div className={actionsStyle}>
        <button
          type="button"
          className={button({ variant: "primary" })}
          disabled={!isHydrated}
          onClick={() => {
            setIsCreating(true);
          }}
        >
          <Plus className={iconStyle} aria-hidden="true" />
          New space
        </button>
      </div>
      <SpaceRows
        list={list}
        orgName={org.name}
        controlsFor={({ id }) => ({
          renderLink: ({ className, children }) => (
            <Link to={spacePath(orgSlug, id)} className={className}>
              {children}
            </Link>
          ),
        })}
      />
      {isCreating && (
        <SpaceDialog
          org={org}
          list={list}
          space={undefined}
          onSaved={(spaceId, message) => {
            setIsCreating(false);
            notify(message);
            router.push(spacePath(orgSlug, spaceId)).catch(console.error);
          }}
          onClose={() => {
            setIsCreating(false);
          }}
        />
      )}
    </>
  );
};
