import { typeId } from "@diorama-server/core/type-ids";
import type { PageProps } from "waku/router";
import { requestNotFound } from "waku/router/server";

import { Feedback } from "../../../../browser/admin/feedback.tsx";
import { AdminPage } from "../../../../components/admin-page.tsx";
import { signedInPageContext } from "../../../../http/page-context.ts";
import { feedbackListInputSchema } from "../../../../shared/feedback.ts";
import { statusStyle } from "../../../../shared/status.ts";

export default async function FeedbackPage({ query }: PageProps<"/org/[slug]/admin/feedback">) {
  const { data, respondWith, appName, ...session } = signedInPageContext();
  const { data: input } = feedbackListInputSchema.safeParse(
    Object.fromEntries(new URLSearchParams(query)),
  );
  // Check for an admin first. Others must get “not found”, not “Invalid page”.
  const listed = await data.feedback(session, input ?? {});
  if (listed.outcome === "not-found") {
    requestNotFound();
    return null;
  }
  if (!input) {
    respondWith(400);
    return (
      <AdminPage tab="feedback">
        <p className={statusStyle}>Invalid page.</p>
      </AdminPage>
    );
  }
  return (
    <AdminPage tab="feedback">
      <Feedback
        orgId={typeId("org", session.principal.orgId)}
        orgSlug={session.principal.orgSlug}
        appName={appName}
        from={input.from}
        page={input.page ?? 1}
        reports={listed.reports}
        hasNext={listed.hasNext}
        now={Temporal.Now.instant().toString()}
      />
    </AdminPage>
  );
}

export const getConfig = async () => ({ render: "dynamic" }) as const;
