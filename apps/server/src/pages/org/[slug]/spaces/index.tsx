import { orgPath } from "@diorama-server/core/orgs/org-paths";
import { typeId } from "@diorama-server/core/type-ids";
import { requestNotFound } from "waku/router/server";

import { SpacesPageTabs } from "../../../../browser/spaces/spaces-tabs.tsx";
import { UsableSpaces } from "../../../../browser/spaces/usable-spaces.tsx";
import { withVisibleCharacters } from "../../../../browser/visible-characters.ts";
import { HomeNav } from "../../../../components/home-nav.tsx";
import { OrgPage } from "../../../../components/org-page.tsx";
import { signedInPageContext } from "../../../../http/page-context.ts";
import { scopesIn } from "../../../../shared/list-search.ts";

export default async function SpacesPage() {
  const { appName, data, ...session } = signedInPageContext();
  const { principal } = session;
  const [listed, org] = await Promise.all([
    data.spaces(session, principal.orgId, "usable"),
    data.orgOf(principal),
  ]);
  if (listed.outcome === "not-found") {
    requestNotFound();
    return null;
  }
  const { orgSlug } = principal;
  const orgName = withVisibleCharacters(org.name);
  return (
    <OrgPage title="Library" breadcrumb={<HomeNav appName={appName} href={orgPath(orgSlug)} />}>
      <SpacesPageTabs orgSlug={orgSlug} orgName={orgName} scopes={scopesIn(org)} />
      <UsableSpaces
        org={{ id: typeId("org", org.id), name: orgName }}
        orgSlug={orgSlug}
        list={listed.list}
      />
    </OrgPage>
  );
}

export const getConfig = async () => ({ render: "dynamic" }) as const;
