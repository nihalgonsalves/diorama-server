import type { AdmittedMember } from "@diorama-server/core/auth/member-store";

import type { IdentityProviders } from "../oauth/providers.ts";
import type { UpstreamUser } from "../oauth/upstream.ts";

export type AdmissionDecision =
  | { outcome: "admitted"; member: AdmittedMember }
  | { outcome: "not-admitted"; orgName: string };

export type SignUp = { type: "open" } | { type: "members-only"; orgName: string };

/** What differs between modes. Org checks are the same in each mode, so they are not here. */
export type Mode = {
  providers: IdentityProviders;
  signUp: SignUp;
  useExtendsAccess: boolean;
  sharesWith: "members" | "guests";
  accountDeletion: "offered" | "not-offered";
  decideAdmission: (
    user: UpstreamUser,
    during: "sign-in" | "refresh",
  ) => Promise<AdmissionDecision>;
};
