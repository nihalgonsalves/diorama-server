import type { PageProps } from "waku/router";
import { Link } from "waku/router/client";

import { css } from "#styled-system/css";
import { flex } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { DeletedList } from "../../../browser/deleted/deleted-list.tsx";
import { HomeCrumbs } from "../../../browser/shell/home-crumbs.tsx";
import { AppPage } from "../../../components/app-page.tsx";
import { signedInPageContext } from "../../../http/page-context.ts";
import { nextPageHref } from "../../../shared/diorama-grid.tsx";
import { emptyListStyle } from "../../../shared/empty-list.tsx";
import { statusStyle } from "../../../shared/status.ts";

const styles = {
  note: css({ marginTop: "0", marginBottom: "4", color: "text-secondary" }),
  more: flex({ justify: "center", marginTop: "4" }),
};

export default async function DeletedPage({ query }: PageProps<"/org/[slug]/deleted">) {
  const { appName, principal, data, respondWith } = signedInPageContext();
  const listed = await data.deleted(principal, query);
  if (listed.outcome === "invalid") respondWith(400);
  return (
    <AppPage
      title="Deleted"
      heading="Deleted"
      breadcrumb={<HomeCrumbs appName={appName} orgSlug={principal.orgSlug} title="Deleted" />}
      principal={principal}
    >
      {listed.outcome === "invalid" ? (
        <p className={statusStyle}>Invalid page.</p>
      ) : (
        <>
          <p className={styles.note}>
            Dioramas are deleted permanently {listed.retention} after you delete them.
          </p>
          {listed.dioramas.length === 0 ? (
            <p className={emptyListStyle}>
              {listed.isFirstPage ? "Nothing deleted." : "Nothing else deleted."}
            </p>
          ) : (
            <DeletedList dioramas={listed.dioramas} now={Temporal.Now.instant().toString()} />
          )}
          {listed.nextCursor !== undefined && (
            <div className={styles.more}>
              <Link to={nextPageHref(listed.nextCursor)} className={button()}>
                More
              </Link>
            </div>
          )}
        </>
      )}
    </AppPage>
  );
}

export const getConfig = async () => ({ render: "dynamic" }) as const;
