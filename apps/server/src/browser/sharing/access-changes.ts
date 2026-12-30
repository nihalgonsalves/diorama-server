import type { GuestRole, SharedRole } from "@diorama-server/core/auth/roles";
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

export type GuestChange = { userId: TypeId<"usr">; to: GuestRole | undefined };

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

export const withGuestChange = (
  sharing: DioramaSharing,
  { userId, to: role }: GuestChange,
): DioramaSharing => ({
  ...sharing,
  guests: sharing.guests.flatMap((shown) => {
    if (shown.user_id !== userId) return [shown];
    return role === undefined ? [] : [{ ...shown, role }];
  }),
});

export type SaveResult =
  | { outcome: "saved"; sharing: DioramaSharing }
  | { outcome: "changed-elsewhere"; sharing: DioramaSharing }
  | { outcome: "not-members"; people: readonly Person[] };

export const saveChanges = async (
  dioramaId: TypeId<"dio">,
  shown: DioramaSharing,
  changes: readonly RoleChange[],
  proposalId?: TypeId<"spr">,
): Promise<SaveResult> => {
  const { error, data } = await safe(
    apiClient.sharing.save({
      diorama_id: dioramaId,
      base_version: shown.version,
      entries: withChanges(shown, changes).entries,
      proposal_id: proposalId,
    }),
  );
  if (data) return { outcome: "saved", sharing: data };
  if (isDefinedError(error) && error.code === "CONFLICT") {
    return { outcome: "changed-elsewhere", sharing: error.data };
  }
  if (isDefinedError(error) && error.code === "NOT_MEMBERS") {
    const { user_ids } = error.data;
    return {
      outcome: "not-members",
      people: changes.flatMap(({ subject }) =>
        subject.kind === "person" && user_ids.includes(subject.user_id) ? [subject] : [],
      ),
    };
  }
  throw error;
};

export const saveGuestChange = async (
  dioramaId: TypeId<"dio">,
  { userId: user_id, to: role }: GuestChange,
): Promise<SaveResult> => {
  const input = { diorama_id: dioramaId, user_id };
  const { error, data } = await safe(
    role === undefined
      ? apiClient.sharing.removeGuest(input)
      : apiClient.sharing.setGuestRole({ ...input, role }),
  );
  if (data) return { outcome: "saved", sharing: data };
  if (isDefinedError(error) && error.code === "CONFLICT") {
    return { outcome: "changed-elsewhere", sharing: error.data };
  }
  throw error;
};
