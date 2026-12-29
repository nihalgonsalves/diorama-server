import type { Refusal } from "../../auth/authorization.ts";
import { personalOrgLimits } from "../../orgs/personal-org-limits.ts";

export type Invalid = { outcome: "invalid"; message: string };

export type PublishFailure = { outcome: "conflict"; currentVersionId: string } | Refusal | Invalid;

export const invalid = (message: string): Invalid => ({ outcome: "invalid", message });

export const draftGone =
  "No such draft, or it expired, was published or belongs to another connection: call start_draft without draft_id.";

export const storageFull = invalid(
  `Your personal organization's ${personalOrgLimits.maxFileBytes / 1024 ** 3} GiB of storage is full. Nothing was changed. To free space, delete dioramas. Then delete them permanently from the list of deleted dioramas.`,
);

export const publishesLimited = invalid(
  `In a personal organization, you can publish ${personalOrgLimits.publishes.count} times in ${personalOrgLimits.publishes.per.total("hours")} hours. Each new draft and each failed attempt counts too. You have reached this limit. Nothing was changed. Try again later.`,
);
