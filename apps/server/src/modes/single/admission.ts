import type { UserIdentity } from "@diorama-server/core/auth/principal";

import { claimValuesSchema, googleIssuer, type IdTokenClaims } from "../../oauth/id-token.ts";

export type AdmissionRule =
  | { kind: "email-domains"; domains: string[] }
  | { kind: "group"; group: string }
  | { kind: "all-users" };

export type AdminRule = { claim: string; values: string[] };

export const isAdmitted = (rule: AdmissionRule, identity: UserIdentity) => {
  if (rule.kind === "all-users") return true;
  if (rule.kind === "group") return identity.groups.includes(rule.group);
  const domain = identity.email?.split("@").at(-1)?.toLowerCase();
  return identity.emailVerified && domain !== undefined && rule.domains.includes(domain);
};

const claimsNeededFor = (rule: AdmissionRule, { iss }: IdTokenClaims) => {
  switch (rule.kind) {
    case "all-users":
      return [];
    case "group":
      return ["groups"];
    case "email-domains":
      return ["email", "email_verified", ...(iss === googleIssuer ? ["hd"] : [])];
    default:
      return rule satisfies never;
  }
};

export const missingClaims = (rule: AdmissionRule, claims: IdTokenClaims) =>
  claimsNeededFor(rule, claims).filter((name) => claims[name] === undefined);

export const hasAdminClaim = (rule: AdminRule | undefined, claims: IdTokenClaims) =>
  rule !== undefined &&
  (claimValuesSchema.parse(claims[rule.claim]) ?? []).some((value) => rule.values.includes(value));
