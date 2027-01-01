import type { Org } from "@diorama-server/core/orgs/org-store";
import type { ComponentProps, ReactNode } from "react";

import { css, cx } from "#styled-system/css";
import { grid, hstack } from "#styled-system/patterns";

import { CardRow } from "../shared/section.tsx";

import { GuardedCheckbox } from "./guarded-checkbox.tsx";
import { hintStyle } from "./sharing/dialog-styles.ts";

export const permissionStyles = {
  permission: hstack({ gap: "3", alignItems: "flex-start" }),
  marker: grid({ flexShrink: "0", placeItems: "center", height: "[1lh]" }),
};

const choiceStyle = cx(permissionStyles.permission, css({ cursor: "pointer" }));

type CheckboxProps = Omit<ComponentProps<typeof GuardedCheckbox>, "id">;

const PermissionChoice = ({
  id,
  label,
  hint,
  ...checkbox
}: CheckboxProps & { id: string; label: string; hint: ReactNode }) => (
  <CardRow>
    <label className={choiceStyle} htmlFor={id}>
      <span className={permissionStyles.marker}>
        <GuardedCheckbox
          {...checkbox}
          id={id}
          aria-labelledby={`${id}-label`}
          aria-describedby={`${id}-hint`}
        />
      </span>
      <span>
        <span id={`${id}-label`}>{label}</span>
        <span id={`${id}-hint`} className={hintStyle}>
          {hint}
        </span>
      </span>
    </label>
  </CardRow>
);

export const SharingChoice = ({
  org,
  ...checkbox
}: CheckboxProps & { org: Pick<Org, "kind" | "name"> }) => (
  <PermissionChoice
    {...checkbox}
    id="manage-sharing"
    label="Manage sharing"
    hint={
      <>
        {org.kind === "personal"
          ? "Invite people by email."
          : `Share and move dioramas within ${org.name}.`}{" "}
        The app must ask you first, so allow only if you trust it to.
      </>
    }
  />
);

export const FeedbackChoice = ({ appName, ...checkbox }: CheckboxProps & { appName: string }) => (
  <PermissionChoice
    {...checkbox}
    id="send-feedback"
    label="Send feedback"
    hint={`Report problems and ideas about ${appName} without asking you. Reports don’t include your name or account. The app must ask you before adding personal details.`}
  />
);
