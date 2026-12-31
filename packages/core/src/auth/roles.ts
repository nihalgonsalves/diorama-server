import { roles as pageRoles } from "@diorama-server/protocol/roles";
import { z } from "zod";

export const roleSchema = z.enum(["viewer", "commenter", "editor", "manager", "owner"]);

export type Role = z.infer<typeof roleSchema>;

export const pageRoleSchema = z.enum(pageRoles);

export type PageRole = z.infer<typeof pageRoleSchema>;

/** The page runtime is versioned, and its first version has no `manager`. */
export const pageRoleOf = (role: Role): PageRole => (role === "manager" ? "owner" : role);

export const heldRoleSchema = roleSchema.exclude(["owner"]);

export type HeldRole = z.infer<typeof heldRoleSchema>;

export const sharedRoleSchema = heldRoleSchema.exclude(["manager"]);

export type SharedRole = z.infer<typeof sharedRoleSchema>;

export const guestRoleSchema = roleSchema.extract(["viewer", "commenter"]);

export type GuestRole = z.infer<typeof guestRoleSchema>;

export const hasRole = (role: Role, minimum: Role) =>
  roleSchema.options.indexOf(role) >= roleSchema.options.indexOf(minimum);

export const highestRole = (held: readonly Role[]) =>
  roleSchema.options.findLast((role) => held.includes(role));

export const guestRolesBelow = (role: GuestRole) =>
  guestRoleSchema.options.filter((held) => !hasRole(held, role));
