import { roles } from "@diorama-server/protocol/roles";
import { z } from "zod";

export const roleSchema = z.enum(roles);

export type Role = z.infer<typeof roleSchema>;

export const sharedRoleSchema = roleSchema.exclude(["owner"]);

export type SharedRole = z.infer<typeof sharedRoleSchema>;

export const guestRoleSchema = roleSchema.extract(["viewer", "commenter"]);

export type GuestRole = z.infer<typeof guestRoleSchema>;

export const hasRole = (role: Role, minimum: Role) =>
  roleSchema.options.indexOf(role) >= roleSchema.options.indexOf(minimum);

export const highestRole = (held: readonly Role[]) =>
  roleSchema.options.findLast((role) => held.includes(role));

export const guestRolesBelow = (role: GuestRole) =>
  guestRoleSchema.options.filter((held) => !hasRole(held, role));
