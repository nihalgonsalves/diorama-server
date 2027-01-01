import type { Org } from "@diorama-server/core/orgs/org-store";
import { Check } from "lucide-react";
import type { ReactNode } from "react";

import {
  FeedbackChoice,
  permissionStyles as styles,
  SharingChoice,
} from "../browser/app-permissions.tsx";
import { iconStyle } from "../shared/icon.ts";
import { CardRow } from "../shared/section.tsx";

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
  appName,
  org,
  offersFeedback,
  formId,
}: {
  appName: string;
  org: Pick<Org, "kind" | "name">;
  offersFeedback: boolean;
  formId?: string;
}) => (
  <>
    <Permission>Read, create, change and delete dioramas and their data</Permission>
    <Permission>Write, resolve and delete comments</Permission>
    <SharingChoice org={org} name="shares_from_chat" form={formId} autoComplete="off" />
    {offersFeedback && (
      <FeedbackChoice
        appName={appName}
        name="sends_feedback"
        form={formId}
        defaultChecked
        autoComplete="off"
      />
    )}
  </>
);
