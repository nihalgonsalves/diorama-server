import type { WebhookSender } from "@diorama-server/core/events/webhook-sender";

import { FetchCapacityError, type SafeRequester } from "../oauth/safe-fetch.ts";

const codeOf = (error: unknown): string => {
  if (!(error instanceof Error)) return "";
  if (error.name === "TimeoutError") return "TIMEOUT";
  const code = "code" in error && typeof error.code === "string" ? error.code : "";
  return code === "" ? codeOf(error.cause) : code;
};

const unreachableBecause = (error: unknown) => {
  const code = codeOf(error);
  if (code.includes("TIMEOUT") || code === "ETIMEDOUT") return "timeout" as const;
  return /CERT|TLS|SSL|SIGNATURE/.test(code)
    ? ("tls_error" as const)
    : ("connection_refused" as const);
};

export const createWebhookSender =
  (request: SafeRequester): WebhookSender =>
  async ({ url, sentFor, headers, body }) => {
    try {
      return await request(
        url,
        { method: "POST", headers, body, sentFor },
        async ({ statusCode: status, body: answer }) => ({
          outcome: "answered" as const,
          status,
          // The status alone decides a delivery, even if the answer is too long or cut off.
          body: await answer.text().catch(() => undefined),
        }),
      );
    } catch (error) {
      if (error instanceof FetchCapacityError) return { outcome: "at-capacity" };
      return { outcome: "unreachable", error: unreachableBecause(error) };
    }
  };
