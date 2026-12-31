import type { PageProps } from "waku/router";
import { requestNotFound } from "waku/router/server";

import { Activity } from "../../../../browser/admin/activity.tsx";
import { withVisibleCharacters } from "../../../../browser/visible-characters.ts";
import { AdminPage } from "../../../../components/admin-page.tsx";
import { signedInPageContext } from "../../../../http/page-context.ts";
import { pagedInputSchema } from "../../../../shared/library.ts";
import { statusStyle } from "../../../../shared/status.ts";

export default async function ActivityPage({ query }: PageProps<"/org/[slug]/admin/activity">) {
  const { data, respondWith, ...session } = signedInPageContext();
  const { data: input } = pagedInputSchema.safeParse(
    Object.fromEntries(new URLSearchParams(query)),
  );
  // Check for an admin first. Others must get “not found”, not “Invalid page”.
  const listed = await data.activity(session, input ?? {});
  if (listed.outcome === "not-found") {
    requestNotFound();
    return null;
  }
  if (!input) {
    respondWith(400);
    return (
      <AdminPage tab="activity">
        <p className={statusStyle}>Invalid page.</p>
      </AdminPage>
    );
  }
  const org = await data.orgOf(session.principal);
  return (
    <AdminPage tab="activity">
      <Activity
        orgSlug={session.principal.orgSlug}
        orgName={withVisibleCharacters(org.name)}
        page={input.page ?? 1}
        events={listed.events}
        hasNext={listed.hasNext}
        now={Temporal.Now.instant().toString()}
      />
    </AdminPage>
  );
}

export const getConfig = async () => ({ render: "dynamic" }) as const;
