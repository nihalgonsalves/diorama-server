import { expect } from "@playwright/test";
import { z } from "zod";

import { composeEnvironment } from "./stack-checkout.ts";
import { storage } from "./stack.ts";

const { E2E_MAILPIT_PORT, E2E_WORKERS_PORT } = composeEnvironment("hosted");

const read = async <Schema extends z.ZodType>(url: string, schema: Schema) =>
  schema.parse(await (await fetch(url)).json());

const mailpitListSchema = z.object({ messages: z.array(z.object({ ID: z.string() })) });

const textsInMailpit = async (address: string) => {
  const api = `http://localhost:${E2E_MAILPIT_PORT}/api/v1`;
  const query = new URLSearchParams({ query: `to:"${address}"` }).toString();
  const { messages } = await read(`${api}/search?${query}`, mailpitListSchema);
  return Promise.all(
    messages.map(
      async ({ ID }) => (await read(`${api}/message/${ID}`, z.object({ Text: z.string() }))).Text,
    ),
  );
};

const workersListSchema = z.object({
  result: z.array(z.object({ messageId: z.string(), to: z.array(z.string()) })),
});

const textsInWorkers = async (address: string) => {
  const api = `http://localhost:${E2E_WORKERS_PORT}/cdn-cgi/local/explorer/api/local/email/sending`;
  const { result } = await read(`${api}?per_page=100`, workersListSchema);
  return Promise.all(
    result
      .filter(({ to }) => to.includes(address))
      .map(async ({ messageId }) => {
        const query = new URLSearchParams({ email_id: messageId }).toString();
        const detailSchema = z.object({ result: z.object({ text: z.string() }) });
        return (await read(`${api}?${query}`, detailSchema)).result.text;
      }),
  );
};

export const emailTextTo = async (address: string) => {
  let texts: string[] = [];
  await expect(async () => {
    texts = await (storage === "workers" ? textsInWorkers : textsInMailpit)(address);
    expect(texts).toHaveLength(1);
  }).toPass({ timeout: 10_000 });
  return texts[0] ?? "";
};
