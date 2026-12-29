import type { SendEmail } from "@cloudflare/workers-types";
import type { EmailFrom, EmailOutcome, EmailSender } from "@diorama-server/core/email/email-sender";
import { z } from "zod";

import { logger } from "../logger.ts";

const outcomeOfError = new Map<string, EmailOutcome>([
  ["E_RECIPIENT_SUPPRESSED", "undeliverable"],
  ["E_DELIVERY_FAILED", "undeliverable"],
  ["E_RATE_LIMIT_EXCEEDED", "try-later"],
  ["E_DAILY_LIMIT_EXCEEDED", "try-later"],
  ["E_INTERNAL_SERVER_ERROR", "try-later"],
]);

const emailErrorSchema = z.object({ code: z.string() });

export const createCloudflareSender =
  (binding: SendEmail, { name, address }: EmailFrom): EmailSender =>
  async (email) => {
    try {
      await binding.send({ ...email, from: { name, email: address } });
      return "accepted";
    } catch (error) {
      const { data } = emailErrorSchema.safeParse(error);
      if (!data) throw error;
      const outcome = outcomeOfError.get(data.code);
      // oxlint-disable-next-line preserve-caught-error -- it can quote the recipient's address
      if (outcome === undefined) throw new Error(`Cloudflare Email failed: ${data.code}`);
      logger.warn("An email was not accepted", { outcome, code: data.code });
      return outcome;
    }
  };
