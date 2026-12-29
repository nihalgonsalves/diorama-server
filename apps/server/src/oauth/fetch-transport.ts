import type { OutboundTransport } from "./safe-fetch.ts";

const readUpTo = async (
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
  signal: AbortSignal,
) => {
  if (!body) return "";
  const reader = body.getReader();
  const { promise: aborted, reject } = Promise.withResolvers<never>();
  const abort = () => {
    reject(signal.reason);
  };
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  try {
    signal.throwIfAborted();
    signal.addEventListener("abort", abort);
    for (;;) {
      // Workers don't end the read of a body when the fetch's signal aborts.
      // oxlint-disable-next-line no-await-in-loop -- one read at a time
      const { done, value } = await Promise.race([reader.read(), aborted]);
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size > maxBytes) throw new Error(`The response is over ${maxBytes} bytes`);
      text += decoder.decode(value, { stream: true });
    }
  } catch (error) {
    void reader.cancel(error).catch(() => undefined);
    throw error;
  } finally {
    signal.removeEventListener("abort", abort);
  }
};

/** Cloudflare answers with these statuses itself when it can't reach a host. */
const unreachableCodes = new Map([
  [521, "ECONNREFUSED"],
  [522, "ETIMEDOUT"],
  [523, "EHOSTUNREACH"],
  [524, "ETIMEDOUT"],
  [525, "ERR_TLS_HANDSHAKE"],
  [526, "ERR_TLS_CERT"],
  [530, "ENOTFOUND"],
]);

/** Only for Workers, whose `fetch` reaches no private network. */
export const fetchTransport: OutboundTransport =
  ({ maxBytes, timeoutMs }) =>
  async ({ url, ...request }) => {
    const signal = AbortSignal.timeout(timeoutMs);
    const { status, headers, body } = await fetch(url, { ...request, redirect: "manual", signal });
    const code = unreachableCodes.get(status);
    if (code !== undefined) {
      await body?.cancel();
      throw Object.assign(new Error(`Cloudflare answered ${status} for ${url.host}`), { code });
    }
    return {
      status,
      contentType: headers.get("content-type") ?? undefined,
      text: async () => readUpTo(body, maxBytes, signal),
      discard: async () => body?.cancel(),
    };
  };
