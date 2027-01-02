import type { Role } from "@diorama-server/core/auth/roles";
import type { Visibility } from "@diorama-server/core/dioramas/diorama-store";
import type { TypeId } from "@diorama-server/core/type-ids";

import type { VersionEntry } from "./diorama-tools.ts";

type AccountChoice = "any" | "ask-which";

const signInQuery = (returnTo: string, account: AccountChoice) =>
  new URLSearchParams({ return_to: returnTo, ...(account !== "any" && { account }) });

export const signInPagePath = "/auth/sign-in";

export const signInPath = (returnTo: string, account: AccountChoice = "any") =>
  `${signInPagePath}?${signInQuery(returnTo, account).toString()}`;

export const justSignedOutPath = `${signInPagePath}?signed_out=true`;
export const accountDeletedPath = `${signInPagePath}?account_deleted=true`;

export const accountPath = "/account";
export const confirmedAnotherAccount = "confirmed-another-account";
export const confirmedAnotherAccountPath = `${accountPath}?deletion=${confirmedAnotherAccount}`;

export const providerSignInPath = "/auth/login";

export const signInAtProviderPath = (
  returnTo: string,
  provider: string,
  account: AccountChoice = "any",
) => {
  const query = signInQuery(returnTo, account);
  query.set("provider", provider);
  return `${providerSignInPath}?${query.toString()}`;
};

export const reviewProviderId = "review";
export const reviewSignInPagePath = "/auth/review";

export const reviewSignInProblems = ["wrong-login", "too-many-attempts"] as const;

export type ReviewSignInProblem = (typeof reviewSignInProblems)[number];

export const reviewSignInPath = ({
  state,
  problem,
}: {
  state: string;
  problem?: ReviewSignInProblem;
}) =>
  `${reviewSignInPagePath}?${new URLSearchParams({ state, ...(problem && { problem }) }).toString()}`;

export type ShellConfig = {
  appName: string;
  orgSlug: string;
  homeOrgSlug: string;
  role: Role;
  owner: string;
  inSpace: boolean;
  hasSpaces: boolean;
  sharedWithYou: boolean;
  visibility: Visibility;
  dioramaId: TypeId<"dio">;
  title: string;
  description?: string | undefined;
  hasThumbnail: boolean;
  pinned: boolean;
  archived: boolean;
  versionId?: TypeId<"ver"> | undefined;
  shownVersionId: TypeId<"ver">;
  versions: VersionEntry[];
  path?: string | undefined;
  contentOrigin: string;
  beginPath: string;
};
