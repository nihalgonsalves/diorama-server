import { jsonCodec } from "@diorama-server/core/json-codec";
import { GenericContainer, type StartedTestContainer, Wait } from "testcontainers";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { z } from "zod";

import { smtpEnvSchema } from "./smtp-config.ts";
import { createSmtpSender } from "./smtp-sender.ts";

const from = { name: "Page & Stage", address: "dioramas@example.com" };
const email = {
  to: "bob@example.com",
  subject: "Alice invited you",
  html: "<p>Open it</p>",
  text: "Open it",
};

let mailpit: StartedTestContainer;

const mailpitApi = async (path: string, init?: RequestInit) =>
  fetch(`http://${mailpit.getHost()}:${mailpit.getMappedPort(8025)}/api/v1/${path}`, init);

const senderTo = (env: Record<string, string>) =>
  createSmtpSender({
    smtp: smtpEnvSchema.parse({ NODE_ENV: "test", SMTP_SECURE: "false", ...env }),
    from,
  });

const mailpitEnv = () => ({
  SMTP_HOST: mailpit.getHost(),
  SMTP_PORT: String(mailpit.getMappedPort(1025)),
});

const refuseRecipientsWith = async (errorCode: number, probability = 100) => {
  const response = await mailpitApi("chaos", {
    method: "PUT",
    body: jsonCodec(z.object({ Recipient: z.record(z.string(), z.number()) })).encode({
      Recipient: { ErrorCode: errorCode, Probability: probability },
    }),
  });
  expect(response.ok).toBe(true);
};

beforeAll(async () => {
  mailpit = await new GenericContainer("axllent/mailpit:v1.35.1")
    .withEnvironment({ MP_ENABLE_CHAOS: "true" })
    .withExposedPorts(1025, 8025)
    .withWaitStrategy(Wait.forHttp("/readyz", 8025))
    .start();
}, 60_000);

beforeEach(async () => {
  await refuseRecipientsWith(550, 0);
});

afterAll(async () => {
  await mailpit.stop();
});

it("delivers both bodies, from the app's name", async () => {
  await expect(senderTo(mailpitEnv())(email)).resolves.toBe("accepted");

  const latest = await mailpitApi("message/latest");
  await expect(latest.json()).resolves.toMatchObject({
    From: { Name: from.name, Address: from.address },
    To: [{ Address: email.to }],
    Subject: email.subject,
    Text: expect.stringContaining(email.text) as unknown,
    HTML: expect.stringContaining(email.html) as unknown,
  });
});

it("tells an address that doesn't exist from a server that is busy", async () => {
  await refuseRecipientsWith(550);
  await expect(senderTo(mailpitEnv())(email)).resolves.toBe("undeliverable");
  await refuseRecipientsWith(451);
  await expect(senderTo(mailpitEnv())(email)).resolves.toBe("try-later");
});

it("can be tried again when no server answers", async () => {
  const send = senderTo({ SMTP_HOST: "127.0.0.1", SMTP_PORT: "1" });
  await expect(send(email)).resolves.toBe("try-later");
});

it("sends nothing without encryption in production", async () => {
  const send = senderTo({ ...mailpitEnv(), NODE_ENV: "production" });
  await expect(send(email)).rejects.toThrow(/STARTTLS/);
});
