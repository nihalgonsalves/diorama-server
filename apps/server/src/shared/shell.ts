import type { Role } from "@diorama-server/core/auth/roles";
import type { Visibility } from "@diorama-server/core/dioramas/diorama-store";
import type { TypeId } from "@diorama-server/core/type-ids";

import type { VersionEntry } from "./diorama-tools.ts";

export const loginPath = "/auth/login";

export const signInPath = (returnTo: string, provider?: string) =>
  `${loginPath}?${new URLSearchParams({ return_to: returnTo, ...(provider !== undefined && { provider }) }).toString()}`;

export const pageSignInPath = "/sign-in";

export const signInFromPagePath = (returnTo: string) =>
  `${pageSignInPath}?${new URLSearchParams({ return_to: returnTo }).toString()}`;

export type ShellConfig = {
  appName: string;
  orgSlug: string;
  role: Role;
  owner: string;
  sharedWithYou: boolean;
  visibility: Visibility;
  dioramaId: TypeId<"dio">;
  title: string;
  description?: string | undefined;
  pinned: boolean;
  archived: boolean;
  versionId?: TypeId<"ver"> | undefined;
  shownVersionId: TypeId<"ver">;
  versions: VersionEntry[];
  path?: string | undefined;
  contentOrigin: string;
  beginPath: string;
};
