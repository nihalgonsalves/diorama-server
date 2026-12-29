import type { EmailSender } from "@diorama-server/core/email/email-sender";
import { html } from "hono/html";

import type { SendAccountDeleted } from "../auth/account-deletion.ts";
import type { Config } from "../config.ts";
import { logger } from "../logger.ts";

export const createAccountDeletedSender = ({
  config: { appName, publicUrl },
  sendEmail,
}: {
  config: Pick<Config, "appName" | "publicUrl">;
  sendEmail: EmailSender;
}): SendAccountDeleted => {
  const subject = `Your ${appName} account was deleted`;
  const deleted = `Your account on ${appName} (${publicUrl.host}) has been deleted, and nobody can open your dioramas any more. Your comments, private page data and files are being erased over the next few hours. This can't be undone.`;
  const kept =
    "Anything you added to the shared page data of other people's dioramas stays there, without your name.";
  const warning =
    "If you didn't ask for this, someone else may have access to the Google or GitHub account you signed in with. Change its password and sign out of it on all other devices.";
  const text = [deleted, kept, warning].join("\n\n");

  return async (to) => {
    try {
      const body = await html`<!doctype html>
        <html lang="en">
          <body>
            <p>${deleted}</p>
            <p>${kept}</p>
            <p>${warning}</p>
          </body>
        </html>`;
      await sendEmail({ to, subject, text, html: body.toString() });
    } catch (error) {
      logger.error("Sending an account deletion email failed", { error });
    }
  };
};
