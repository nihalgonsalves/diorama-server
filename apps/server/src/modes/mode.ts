import type { AdmittedMember } from "@diorama-server/core/auth/member-store";
import type { Principal } from "@diorama-server/core/auth/principal";

import type { IdTokenClaims } from "../oauth/id-token.ts";

export type AdmissionDecision =
  | { outcome: "admitted"; member: AdmittedMember }
  | { outcome: "not-admitted"; orgName: string };

/** What differs between modes. Org checks are the same in each mode, so they are not here. */
export type Mode = {
  decideAdmission: (
    claims: IdTokenClaims,
    during: "sign-in" | "refresh",
  ) => Promise<AdmissionDecision>;
  orgNameOf: (principal: Principal) => Promise<string>;
};
