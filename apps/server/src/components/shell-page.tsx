import { requestNotFound } from "waku/router/server";

import { css } from "#styled-system/css";

import { accountName } from "../auth/account-name.ts";
import { DeletedNotice } from "../browser/shell/deleted-notice.tsx";
import { HomeCrumbs } from "../browser/shell/home-crumbs.tsx";
import { Shell } from "../browser/shell/shell.tsx";
import { signedInPageContext } from "../http/page-context.ts";
import { documentTitle } from "../shared/document-title.ts";
import { statusStyle } from "../shared/status.ts";
import { TopBar } from "../shared/top-bar.tsx";

import { Account } from "./account.tsx";

const styles = {
  // Not on body, which would stay styled once a navigation leaves the shell.
  page: css({
    display: "flex",
    flexDirection: "column",
    height: "[100dvh]",
    background: "background-primary",
  }),
};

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
  return (
    <div className={styles.page}>
      {found.outcome === "deleted" ? (
        <>
          <title>{documentTitle(`${found.title} (deleted)`, appName)}</title>
          <TopBar
            start={<HomeCrumbs appName={appName} orgSlug={principal.orgSlug} title={found.title} />}
            end={account}
          />
          <DeletedNotice
            id={found.dioramaId}
            title={found.title}
            purgeDueAt={found.purgeDueAt}
            now={Temporal.Now.instant().toString()}
          />
        </>
      ) : found.outcome === "found" ? (
        <Shell
          key={`${found.config.dioramaId}/${found.config.shownVersionId}`}
          config={found.config}
          account={account}
        />
      ) : (
        <>
          <title>{documentTitle("Invalid path", appName)}</title>
          <TopBar
            start={
              <HomeCrumbs appName={appName} orgSlug={principal.orgSlug} title="Invalid path" />
            }
            end={account}
          />
          <p className={statusStyle}>Invalid path.</p>
        </>
      )}
    </div>
  );
};
