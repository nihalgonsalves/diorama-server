import type { InvitationStore } from "@diorama-server/core/sharing/invitation-store";
import { Hono } from "hono";

import type { UnsubscribeLinks } from "../email/unsubscribe-links.ts";
import type { Pages } from "../http/pages.ts";
import { unsubscribePath } from "../shared/invitations.ts";

/** Mail apps post here themselves, from anywhere and without cookies: https://www.rfc-editor.org/rfc/rfc8058 */
export const createUnsubscribeRoutes = ({
  unsubscribeLinks,
  invitations,
  pages,
}: {
  unsubscribeLinks: UnsubscribeLinks;
  invitations: Pick<InvitationStore, "optOut">;
  pages: Pages;
}) =>
  new Hono().post(unsubscribePath, async (c) => {
    const email = await unsubscribeLinks.emailIn(c.req.query("token") ?? "");
    if (email === undefined) return c.text("This link doesn't work.", 400);
    await invitations.optOut(email);
    return pages.renderUnsubscribed(c);
  });
