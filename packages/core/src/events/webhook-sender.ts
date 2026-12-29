/** The error categories from the spec. Don't add detail about what the endpoint answered. */
export const webhookErrors = [
  "connection_refused",
  "timeout",
  "tls_error",
  "http_4xx",
  "http_5xx",
  "challenge_failed",
] as const;

export type WebhookError = (typeof webhookErrors)[number];

export type WebhookRequest = {
  url: URL;
  /** Who the request is for, so that one person's slow endpoints can't hold up everyone's. */
  sentFor: string | undefined;
  headers: Record<string, string>;
  body: Uint8Array<ArrayBuffer>;
};

/** Must not follow redirects or reach private addresses. */
export type WebhookSender = (request: WebhookRequest) => Promise<
  | { outcome: "at-capacity" }
  | { outcome: "answered"; status: number; body: string | undefined }
  | {
      outcome: "unreachable";
      error: Extract<WebhookError, "connection_refused" | "timeout" | "tls_error">;
    }
>;
