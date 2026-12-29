import type { Forbidden } from "./authorization.ts";

export const forbiddenMessage = ({ role, minimumRole }: Forbidden) =>
  minimumRole === "owner"
    ? `Only the diorama's owner can do this, and your role on it is ${role}.`
    : `This needs the ${minimumRole} role on the diorama, and your role on it is ${role}.`;
