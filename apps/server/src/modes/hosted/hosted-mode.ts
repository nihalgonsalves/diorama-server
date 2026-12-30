import type { OrgStore } from "@diorama-server/core/orgs/org-store";

import { googleIssuer } from "../../oauth/id-token.ts";
import type { UpstreamUser } from "../../oauth/upstream.ts";
import type { Mode } from "../mode.ts";

const hasVerifiedGmail = ({ identity, claims }: UpstreamUser) =>
  identity.issuer === googleIssuer &&
  claims["email_verified"] === true &&
  identity.email?.toLowerCase().endsWith("@gmail.com") === true;

export const createHostedMode = async (orgs: OrgStore): Promise<Omit<Mode, "providers">> => {
  await orgs.ensureNoTeamOrgs();

  return {
    signUp: { type: "open" },
    sharesWith: "guests",
    useExtendsAccess: true,
    accountDeletion: "offered",
    decideAdmission: async (user) => ({
      outcome: "admitted",
      member: {
        org: { type: "personal" },
        identity: {
          ...user.identity,
          emailVerified: user.identity.emailVerified || hasVerifiedGmail(user),
          groups: [],
        },
        orgRole: "admin",
      },
    }),
  };
};
