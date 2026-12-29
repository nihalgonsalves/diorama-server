import type { OrgMember } from "@diorama-server/core/auth/principal";
import type { ContentAccess } from "@diorama-server/core/content/content-access";
import type { DioramaService } from "@diorama-server/core/dioramas/diorama-service";
import type { Org } from "@diorama-server/core/orgs/org-store";

import type { Config } from "../../config.ts";
import type { ViewerResources } from "../view-resource.ts";

export type DioramaToolsContext = {
  config: Config;
  principal: OrgMember;
  oauthGrantId: string;
  getOrg: () => Promise<Org>;
  dioramas: DioramaService;
  contentAccess: ContentAccess;
  viewerResources: ViewerResources;
  pageEssentials: string;
};
