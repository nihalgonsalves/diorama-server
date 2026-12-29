import { DeletedList } from "../../../browser/deleted/deleted-list.tsx";
import { HomeCrumbs } from "../../../browser/shell/shell.tsx";
import { AppPage } from "../../../components/app-page.tsx";
import { signedInPageContext } from "../../../http/page-context.ts";

export default async function DeletedPage() {
  const { appName, principal, data } = signedInPageContext();
  return (
    <AppPage
      title="Deleted"
      heading="Deleted"
      breadcrumb={<HomeCrumbs appName={appName} orgSlug={principal.orgSlug} title="Deleted" />}
      principal={principal}
    >
      <DeletedList
        dioramas={await data.deleted(principal)}
        now={Temporal.Now.instant().toString()}
      />
    </AppPage>
  );
}

export const getConfig = async () => ({ render: "dynamic" }) as const;
