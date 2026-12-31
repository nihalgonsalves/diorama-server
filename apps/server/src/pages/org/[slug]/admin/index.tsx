import { typeId } from "@diorama-server/core/type-ids";
import { requestNotFound } from "waku/router/server";

import { Spaces } from "../../../../browser/admin/spaces.tsx";
import { withVisibleCharacters } from "../../../../browser/visible-characters.ts";
import { AdminPage } from "../../../../components/admin-page.tsx";
import { signedInPageContext } from "../../../../http/page-context.ts";

export default async function SpacesPage() {
  const { data, ...session } = signedInPageContext();
  const { principal } = session;
  const listed = await data.spaces(session, principal.orgId, "all");
  if (listed.outcome === "not-found") {
    requestNotFound();
    return null;
  }
  const org = await data.orgOf(principal);
  return (
    <AdminPage tab="spaces">
      <Spaces
        org={{
          id: typeId("org", org.id),
          name: withVisibleCharacters(org.name),
        }}
        rendered={{ data: listed.list, at: Temporal.Now.instant().toString() }}
      />
    </AdminPage>
  );
}

export const getConfig = async () => ({ render: "dynamic" }) as const;
