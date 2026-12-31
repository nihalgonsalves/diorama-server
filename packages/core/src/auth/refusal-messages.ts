import type { Forbidden } from "./authorization.ts";

export const forbiddenMessage = ({ role, minimumRole }: Forbidden) => {
  if (minimumRole !== "owner") {
    return `This needs the ${minimumRole} role on the diorama, and your role on it is ${role}.`;
  }
  return role === "manager"
    ? "Only a person who owns a diorama can do this. A space owns this diorama."
    : `Only the diorama's owner can do this, and your role on it is ${role}.`;
};
