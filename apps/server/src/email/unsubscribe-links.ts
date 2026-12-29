import { z } from "zod";

import { createSealer } from "../auth/sealer.ts";
import type { Config } from "../config.ts";
import { unsubscribePath } from "../shared/invitations.ts";

const subject = "invitation-emails";

export const createUnsubscribeLinks = ({
  serverSecrets,
  publicUrl,
}: Pick<Config, "serverSecrets" | "publicUrl">) => {
  const sealer = createSealer(serverSecrets, "unsubscribe", z.object({ email: z.string() }));
  return {
    urlFor: async (email: string) => {
      const url = new URL(unsubscribePath, publicUrl);
      url.searchParams.set("token", await sealer.seal(subject, { email }));
      return url;
    },
    emailIn: async (token: string) => {
      const opened = await sealer.open(subject, token);
      return opened.type === "opened" ? opened.payload.email : undefined;
    },
  };
};

export type UnsubscribeLinks = ReturnType<typeof createUnsubscribeLinks>;
