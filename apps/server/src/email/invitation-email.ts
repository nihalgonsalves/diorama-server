import type { Email, EmailSender } from "@diorama-server/core/email/email-sender";
import type { SendInvitation } from "@diorama-server/core/sharing/invitation-service";
import { html } from "hono/html";

import type { Config } from "../config.ts";
import { logger } from "../logger.ts";
import { invitationPath } from "../shared/invitations.ts";

import { createUnsubscribeLinks } from "./unsubscribe-links.ts";

const actions = { viewer: "view", commenter: "view and comment on" } as const;

export const createInvitationSender = ({
  config,
  sendEmail,
}: {
  config: Pick<Config, "appName" | "privacyUrl" | "publicUrl" | "serverSecrets">;
  sendEmail: EmailSender;
}): SendInvitation => {
  const { appName, privacyUrl, publicUrl } = config;
  const unsubscribeLinks = createUnsubscribeLinks(config);

  const compose = async ({
    to,
    inviterEmail,
    role,
    token,
  }: Parameters<SendInvitation>[0]): Promise<Email> => {
    const acceptUrl = new URL(invitationPath(token), publicUrl).href;
    const unsubscribeUrl = (await unsubscribeLinks.urlFor(to)).href;
    const invited = `${inviterEmail} invited you to ${actions[role]} a page on ${appName}.`;
    const terms =
      "The link works once, for 7 days. Anyone who has it can use it, so don't forward this email.";
    const ignore = `If you don't know ${inviterEmail}, ignore this email.`;
    const stop = "Don't send me any more invitations";
    const privacy = "Privacy policy";
    return {
      to,
      subject: `${inviterEmail} invited you to a page on ${appName}`,
      text: [
        invited,
        `Open the invitation:\n${acceptUrl}`,
        terms,
        ignore,
        `${stop}:\n${unsubscribeUrl}`,
        ...(privacyUrl === undefined ? [] : [`${privacy}:\n${privacyUrl}`]),
      ].join("\n\n"),
      html: (
        await html`<!doctype html>
          <html lang="en">
            <body>
              <p>${invited}</p>
              <p><a href="${acceptUrl}">Open the invitation</a></p>
              <p>${terms}</p>
              <p>${ignore}</p>
              <p><a href="${unsubscribeUrl}">${stop}</a></p>
              ${privacyUrl !== undefined && html`<p><a href="${privacyUrl}">${privacy}</a></p>`}
            </body>
          </html>`
      ).toString(),
      headers: {
        "List-Unsubscribe": `<${unsubscribeUrl}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      },
    };
  };

  return async (invitation) => {
    const email = await compose(invitation);
    try {
      return await sendEmail(email);
    } catch (error) {
      logger.error("Sending an invitation failed", { error });
      return "try-later";
    }
  };
};
