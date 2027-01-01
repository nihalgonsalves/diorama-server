import type { AccessSubject, DioramaSharing } from "../../shared/sharing.ts";

export const everyone: AccessSubject = { kind: "everyone" };

export const keyOf = (subject: AccessSubject) =>
  subject.kind === "person" ? subject.user_id : subject.kind;

export const roleOf = ({ entries }: DioramaSharing, subject: AccessSubject) =>
  entries.find((entry) => keyOf(entry.subject) === keyOf(subject))?.role;
