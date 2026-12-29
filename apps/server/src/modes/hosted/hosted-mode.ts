import type { OrgStore } from "@diorama-server/core/orgs/org-store";

import type { Mode } from "../mode.ts";

export const createHostedMode = async (orgs: OrgStore): Promise<Omit<Mode, "providers">> => {
  await orgs.ensureNoTeamOrgs();

  return {
    useExtendsAccess: true,
    decideAdmission: async ({ identity }) => ({
      outcome: "admitted",
      member: {
        org: { type: "personal" },
        identity: { ...identity, groups: [] },
        orgRole: "admin",
      },
    }),
  };
};
