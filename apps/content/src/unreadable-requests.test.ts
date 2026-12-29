import { once } from "node:events";
import { createServer, request } from "node:http";

import { expect, it } from "vitest";

import { answerUnreadableRequests } from "./unreadable-requests.ts";

it("a request with too many cookies is refused under a policy that allows nothing", async () => {
  const server = createServer((_, response) => response.end("read"));
  answerUnreadableRequests(server);
  await once(server.listen(0, "127.0.0.1"), "listening");
  try {
    const address = server.address();
    if (address === null || typeof address === "string") throw new Error("No port");
    const response = await new Promise<{ status?: number | undefined; policy: unknown }>(
      (resolve, reject) => {
        request({ port: address.port, headers: { cookie: "x".repeat(40_000) } }, (incoming) => {
          incoming.resume();
          resolve({
            status: incoming.statusCode,
            policy: incoming.headers["content-security-policy"],
          });
        })
          .on("error", reject)
          .end();
      },
    );
    expect(response).toStrictEqual({
      status: 431,
      policy: "default-src 'none'; sandbox; frame-ancestors 'none'",
    });
  } finally {
    server.close();
  }
});
