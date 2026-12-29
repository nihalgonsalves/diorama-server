import type { OrgMember } from "@diorama-server/core/auth/principal";
import type { Services } from "@diorama-server/core/services";
import type { z } from "zod";

import type { firstDioramaProgressSchema, firstDioramaScopeSchema } from "../shared/api.ts";
import { connectedAppNames } from "../shared/connected-apps.ts";

import type { ConnectedAppsData } from "./account-page.ts";

export const createFirstDioramaProgress =
  ({
    dioramasFor,
    connectedApps,
  }: {
    dioramasFor: Services["dioramasFor"];
    connectedApps: ConnectedAppsData;
  }) =>
  async (
    principal: OrgMember,
    scope: z.infer<typeof firstDioramaScopeSchema>,
  ): Promise<z.infer<typeof firstDioramaProgressSchema>> => {
    const [listed, apps] = await Promise.all([
      dioramasFor(principal).list({ limit: 1, scope }),
      connectedApps(principal),
    ]);
    return {
      connected_apps: connectedAppNames(apps),
      has_dioramas:
        listed.outcome === "listed" &&
        listed.dioramas.length + (listed.pinnedDioramas?.length ?? 0) > 0,
    };
  };

export type FirstDioramaProgress = ReturnType<typeof createFirstDioramaProgress>;
