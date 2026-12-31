import { hasRole, type Role } from "./roles.ts";

export const minimumRoles = {
  read: "viewer",
  read_comments: "viewer",
  comment: "commenter",
  resolve_comment: "commenter",
  publish: "editor",
  share: "owner",
  propose_sharing: "owner",
  manage_page_data: "manager",
  move: "manager",
  archive: "manager",
  delete: "manager",
  restore: "manager",
  purge: "owner",
} as const satisfies Record<string, Role>;

export type DioramaAction = keyof typeof minimumRoles;

export const roleAllows = (role: Role, action: DioramaAction) =>
  hasRole(role, minimumRoles[action]);

export const minimumRoleForAnyThread = "editor";

export const mayResolveThread = (role: Role, isOwnThread: boolean) =>
  roleAllows(role, "resolve_comment") && (isOwnThread || hasRole(role, minimumRoleForAnyThread));
