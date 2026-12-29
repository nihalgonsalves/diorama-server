import type { Refusal } from "../../auth/authorization.ts";

export type Invalid = { outcome: "invalid"; message: string };

export type PublishFailure = { outcome: "conflict"; currentVersionId: string } | Refusal | Invalid;

export const invalid = (message: string): Invalid => ({ outcome: "invalid", message });

export const draftGone =
  "No such draft, or it expired, was published or belongs to another connection: call start_draft without draft_id.";
