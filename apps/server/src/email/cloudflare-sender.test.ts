import { expect, it } from "vitest";

import { createCloudflareSender } from "./cloudflare-sender.ts";

const email = { to: "bob@example.com", subject: "Hi", html: "<p>Hi</p>", text: "Hi" };

const sendRefusedWith = async (code: string) =>
  createCloudflareSender(
    {
      send: async () => {
        throw Object.assign(new Error("Refused"), { code });
      },
    },
    { name: "Diorama", address: "dioramas@example.com" },
  )(email);

it("tells a refused recipient from a limit and from a wrong setting", async () => {
  await expect(sendRefusedWith("E_RECIPIENT_SUPPRESSED")).resolves.toBe("undeliverable");
  await expect(sendRefusedWith("E_DAILY_LIMIT_EXCEEDED")).resolves.toBe("try-later");
  await expect(sendRefusedWith("E_SENDER_NOT_VERIFIED")).rejects.toThrow("E_SENDER_NOT_VERIFIED");
});
