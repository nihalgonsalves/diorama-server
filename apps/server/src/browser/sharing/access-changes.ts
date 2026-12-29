import type { SharedRole } from "@diorama-server/core/auth/roles";
import type { TypeId } from "@diorama-server/core/type-ids";
import { isDefinedError, safe } from "@orpc/client";

import type { AccessSubject, DioramaSharing, Person } from "../../shared/sharing.ts";
import { apiClient } from "../api-client.ts";

export type RoleChange = { subject: AccessSubject; to: SharedRole | undefined };

export const subjectOf = ({ user_id, name, email }: Person): AccessSubject => ({
  kind: "person",
  user_id,
  name,
  email,
});

const keyOf = (subject: AccessSubject) =>
  subject.kind === "person" ? subject.user_id : subject.kind;

export const roleOf = ({ entries }: DioramaSharing, subject: AccessSubject) =>
  entries.find((entry) => keyOf(entry.subject) === keyOf(subject))?.role;

export const withChanges = (
  sharing: DioramaSharing,
  changes: readonly RoleChange[],
): DioramaSharing => {
  const entries = new Map(sharing.entries.map((entry) => [keyOf(entry.subject), entry]));
  for (const { subject, to: role } of changes) {
    if (role === undefined) entries.delete(keyOf(subject));
    else entries.set(keyOf(subject), { subject, role });
  }
  return { ...sharing, entries: [...entries.values()] };
};

export type SaveResult =
  | { outcome: "saved"; sharing: DioramaSharing }
  | { outcome: "changed-elsewhere"; sharing: DioramaSharing }
  | { outcome: "not-members"; userIds: readonly string[] };

export const saveChanges = async (
  dioramaId: TypeId<"dio">,
  shown: DioramaSharing,
  changes: readonly RoleChange[],
): Promise<SaveResult> => {
  const { error, data } = await safe(
    apiClient.sharing.save({
      diorama_id: dioramaId,
      base_version: shown.version,
      entries: withChanges(shown, changes).entries,
    }),
  );
  if (data) return { outcome: "saved", sharing: data };
  if (isDefinedError(error) && error.code === "CONFLICT") {
    return { outcome: "changed-elsewhere", sharing: error.data };
  }
  if (isDefinedError(error) && error.code === "NOT_MEMBERS") {
    return { outcome: "not-members", userIds: error.data.user_ids };
  }
  throw error;
};
