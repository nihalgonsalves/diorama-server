import type { Org } from "@diorama-server/core/orgs/org-store";
import { Check } from "lucide-react";
import type { ReactNode } from "react";

import { css, cx } from "#styled-system/css";
import { grid, hstack } from "#styled-system/patterns";

import { GuardedCheckbox } from "../browser/guarded-checkbox.tsx";
import { hintStyle } from "../browser/sharing/dialog-styles.ts";
import { iconStyle } from "../shared/icon.ts";
import { CardRow } from "../shared/section.tsx";

const styles = {
  permission: hstack({ gap: "3", alignItems: "flex-start" }),
  marker: grid({ flexShrink: "0", placeItems: "center", height: "[1lh]" }),
  choice: css({ cursor: "pointer" }),
};

const sharingId = "shares-from-chat";

const Permission = ({ children }: { children: ReactNode }) => (
  <CardRow>
    <div className={styles.permission}>
      <span className={styles.marker}>
        <Check className={iconStyle} aria-hidden="true" />
      </span>
      <span>{children}</span>
    </div>
  </CardRow>
);

export const ConsentPermissions = ({
  org,
  formId,
}: {
  org: Pick<Org, "kind" | "name">;
  formId?: string;
}) => (
  <>
    <Permission>Read, create, change and delete dioramas and their data</Permission>
    <Permission>Write, resolve and delete comments</Permission>
    <CardRow>
      <label className={cx(styles.permission, styles.choice)} htmlFor={sharingId}>
        <span className={styles.marker}>
          <GuardedCheckbox
            id={sharingId}
            name="shares_from_chat"
            form={formId}
            autoComplete="off"
          />
        </span>
        <span>
          {org.kind === "personal"
            ? "Invite people by email"
            : `Share and move dioramas within ${org.name}`}
          <span className={hintStyle}>
            The app must ask you first. Allow only if you trust it to.
          </span>
        </span>
      </label>
    </CardRow>
  </>
);
