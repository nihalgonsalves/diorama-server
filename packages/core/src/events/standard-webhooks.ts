import { z } from "zod";

import { utf8 } from "../crypto/encoding.ts";

const prefix = "whsec_";

const keyOf = (secret: string) => {
  try {
    return Uint8Array.fromBase64(secret.slice(prefix.length));
  } catch {
    return undefined;
  }
};

const secretFormat = `Expected ${prefix} and the base64 of 24 to 64 bytes`;

export const webhookSecretSchema = z
  .string()
  .max(100, secretFormat)
  .regex(/^whsec_[A-Za-z0-9+/]+={0,2}$/, secretFormat)
  .refine((secret) => {
    const length = keyOf(secret)?.length ?? 0;
    return length >= 24 && length <= 64;
  }, secretFormat);

/** https://github.com/standard-webhooks/standard-webhooks/blob/main/spec/standard-webhooks.md */
export const signWebhook = async (
  secret: string,
  messageId: string,
  sentAt: Temporal.Instant,
  body: Uint8Array<ArrayBuffer>,
) => {
  const bytes = keyOf(secret);
  if (!bytes) throw new Error("The webhook secret isn't base64");
  const timestamp = String(Math.floor(sentAt.epochMilliseconds / 1000));
  const key = await crypto.subtle.importKey(
    "raw",
    bytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signed = new Blob([utf8.encode(`${messageId}.${timestamp}.`), body]);
  const signature = await crypto.subtle.sign("HMAC", key, await signed.arrayBuffer());
  return {
    "webhook-id": messageId,
    "webhook-timestamp": timestamp,
    "webhook-signature": `v1,${new Uint8Array(signature).toBase64()}`,
  };
};
