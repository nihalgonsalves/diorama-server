import { requestNotFound } from "waku/router/server";

import { accountName } from "../auth/account-name.ts";
import { DeletedNotice } from "../browser/shell/deleted-notice.tsx";
import { HomeCrumbs } from "../browser/shell/home-crumbs.tsx";
import { OrgFrame } from "../browser/shell/org-frame.tsx";
import { signedInPageContext } from "../http/page-context.ts";
import { documentTitle } from "../shared/document-title.ts";
import { statusStyle } from "../shared/status.ts";

import { Account } from "./account.tsx";

export const ShellPage = async (props: {
  slug: string;
  id: string;
  versionId?: string;
  query: string;
}) => {
  const { query, ...params } = props;
  const { appName, principal, data, respondWith } = signedInPageContext();
  const found = await data.shell(principal, { params, query });
  if (found.outcome === "not-found") {
    requestNotFound();
    return null;
  }
  if (found.outcome === "invalid") respondWith(400);
  const account = <Account name={accountName(principal)} />;
  if (found.outcome === "found") return <OrgFrame config={found.config} account={account} />;
  const title = found.outcome === "deleted" ? found.title : "Invalid path";
  return (
    <OrgFrame
      height="viewport"
      breadcrumb={<HomeCrumbs appName={appName} orgSlug={principal.orgSlug} title={title} />}
      account={account}
    >
      {found.outcome === "deleted" ? (
        <>
          <title>{documentTitle(`${title} (deleted)`, appName)}</title>
          <DeletedNotice
            id={found.dioramaId}
            title={title}
            purgeDueAt={found.purgeDueAt}
            now={Temporal.Now.instant().toString()}
          />
        </>
      ) : (
        <>
          <title>{documentTitle(title, appName)}</title>
          <p className={statusStyle}>Invalid path.</p>
        </>
      )}
    </OrgFrame>
  );
};
