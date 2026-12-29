import type { EmailFrom, EmailSender } from "@diorama-server/core/email/email-sender";
import { createTransport } from "nodemailer";
import { z } from "zod";

import { logger } from "../logger.ts";

import type { SmtpConfig } from "./smtp-config.ts";

const connectTimeout = Temporal.Duration.from({ seconds: 10 });
const replyTimeout = Temporal.Duration.from({ minutes: 1 });

const connectionErrors = new Set(["ECONNECTION", "ETIMEDOUT", "ESOCKET", "EDNS"]);

const smtpErrorSchema = z.object({
  code: z.string(),
  originalCode: z.string().optional(),
  command: z.string().optional(),
  responseCode: z.number().optional(),
});

const outcomeOf = ({ code, command, responseCode }: z.output<typeof smtpErrorSchema>) => {
  if (responseCode === undefined) return connectionErrors.has(code) ? "try-later" : undefined;
  if (responseCode < 500) return "try-later";
  return command === "RCPT TO" || command === "DATA" ? "undeliverable" : undefined;
};

export const createSmtpSender = ({
  smtp,
  from,
}: {
  smtp: SmtpConfig;
  from: EmailFrom;
}): EmailSender => {
  const transport = createTransport({
    ...smtp,
    connectionTimeout: connectTimeout.total("milliseconds"),
    greetingTimeout: connectTimeout.total("milliseconds"),
    socketTimeout: replyTimeout.total("milliseconds"),
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  return async ({ to, ...email }) => {
    try {
      // An object, as Nodemailer reads a string as a list of addresses.
      await transport.sendMail({ ...email, from, to: { name: "", address: to } });
      return "accepted";
    } catch (error) {
      const { data } = smtpErrorSchema.safeParse(error);
      if (!data) throw error;
      const outcome = outcomeOf(data);
      // oxlint-disable-next-line preserve-caught-error -- it can quote the recipient's address
      if (outcome === undefined) throw new Error(`SMTP failed: ${Object.values(data).join(" ")}`);
      logger.warn("An email was not accepted", { outcome, ...data });
      return outcome;
    }
  };
};
