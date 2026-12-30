import type { PageProps } from "waku/router";
import { z } from "zod";

import { css } from "#styled-system/css";

import { DeletedList } from "../../../browser/deleted/deleted-list.tsx";
import { HomeCrumbs } from "../../../browser/shell/home-crumbs.tsx";
import { OrgPage } from "../../../components/org-page.tsx";
import { signedInPageContext } from "../../../http/page-context.ts";
import { deletedInputSchema } from "../../../shared/library.ts";
import { daysOf } from "../../../shared/locale.ts";
import { statusStyle } from "../../../shared/status.ts";

const noteStyle = css({ marginTop: "0", marginBottom: "4", color: "text-secondary" });

export default async function DeletedPage({ query }: PageProps<"/org/[slug]/deleted">) {
  const { appName, principal, data, deletedRetention, respondWith } = signedInPageContext();
  const { data: input } = deletedInputSchema.safeParse(
    Object.fromEntries(new URLSearchParams(query)),
  );
  const listed = input && (await data.deleted(principal, input));
  if (listed?.outcome !== "listed") respondWith(400);
  return (
    <OrgPage
      title="Deleted"
      breadcrumb={<HomeCrumbs appName={appName} orgSlug={principal.orgSlug} title="Deleted" />}
    >
      {input && listed?.outcome === "listed" ? (
        <>
          <p className={noteStyle}>
            Dioramas are deleted permanently {daysOf(deletedRetention)} after you delete them.
          </p>
          <DeletedList
            orgSlug={principal.orgSlug}
            page={input.page ?? 1}
            input={z.encode(deletedInputSchema, input)}
            rendered={{ data: listed.deleted, at: Temporal.Now.instant().toString() }}
          />
        </>
      ) : (
        <p className={statusStyle}>Invalid page.</p>
      )}
    </OrgPage>
  );
}

export const getConfig = async () => ({ render: "dynamic" }) as const;
