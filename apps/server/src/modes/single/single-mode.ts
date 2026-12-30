import type { OrgStore } from "@diorama-server/core/orgs/org-store";

import { logger } from "../../logger.ts";
import type { Mode } from "../mode.ts";

import { hasAdminClaim, isAdmitted, missingClaims } from "./admission.ts";
import type { SingleModeConfig } from "./config.ts";

export const createSingleMode = async (
  config: SingleModeConfig,
  orgs: OrgStore,
): Promise<Omit<Mode, "providers">> => {
  const org = await orgs.ensureSingleOrg(config.org);

  return {
    signUp: { type: "members-only", orgName: org.name },
    sharesWith: "members",
    useExtendsAccess: false,
    accountDeletion: "not-offered",
    decideAdmission: async (user, during) => {
      const { identity } = user;
      if (!isAdmitted(config.admissionRule, identity)) {
        logger.warn("The admission rule refused a person", {
          during,
          rule: config.admissionRule.kind,
          subject: identity.subject,
          missingClaims: missingClaims(config.admissionRule, user),
        });
        return { outcome: "not-admitted", orgName: org.name };
      }
      return {
        outcome: "admitted",
        member: {
          org: { type: "existing", orgId: org.id },
          identity,
          orgRole: hasAdminClaim(config.adminRule, user) ? "admin" : "member",
        },
      };
    },
  };
};
