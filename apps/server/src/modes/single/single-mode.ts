import type { OrgStore } from "@diorama-server/core/orgs/org-store";

import { logger } from "../../logger.ts";
import { identityFrom } from "../../oauth/id-token.ts";
import type { Mode } from "../mode.ts";

import { hasAdminClaim, isAdmitted, missingClaims } from "./admission.ts";
import type { SingleModeConfig } from "./config.ts";

export const createSingleMode = async (config: SingleModeConfig, orgs: OrgStore): Promise<Mode> => {
  const org = await orgs.ensureSingleOrg(config.org);

  return {
    orgNameOf: async () => org.name,
    decideAdmission: async (claims, during) => {
      const identity = identityFrom(claims);
      if (!isAdmitted(config.admissionRule, identity)) {
        logger.warn("The admission rule refused a person", {
          during,
          rule: config.admissionRule.kind,
          subject: identity.subject,
          missingClaims: missingClaims(config.admissionRule, claims),
        });
        return { outcome: "not-admitted", orgName: org.name };
      }
      return {
        outcome: "admitted",
        member: {
          orgId: org.id,
          identity,
          orgRole: hasAdminClaim(config.adminRule, claims) ? "admin" : "member",
        },
      };
    },
  };
};
