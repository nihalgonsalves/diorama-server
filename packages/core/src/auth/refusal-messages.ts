import type { Forbidden } from "./authorization.ts";

export const forbiddenMessage = ({ role, minimumRole }: Forbidden) => {
  if (minimumRole !== "owner") {
    return `This needs the ${minimumRole} role on the diorama, and your role on it is ${role}.`;
  }
  return role === "manager"
    ? "A space owns this diorama, so nobody can share it or delete it permanently. The space decides who can open it."
    : `Only the diorama's owner can do this, and your role on it is ${role}.`;
};
