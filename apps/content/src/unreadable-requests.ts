import type { Duplex } from "node:stream";

import type { ServerType } from "@hono/node-server";

import { lockedDownPolicy } from "./headers.ts";

/**
 * Node refuses requests that it can't parse, such as ones with too many cookies, before the app
 * sees them, and its own answer has no policy.
 */
export const answerUnreadableRequests = (server: ServerType) => {
  server.on("clientError", (error: NodeJS.ErrnoException, socket: Duplex) => {
    if (error.code === "ECONNRESET" || !socket.writable) {
      socket.destroy();
      return;
    }
    const status =
      error.code === "HPE_HEADER_OVERFLOW"
        ? "431 Request Header Fields Too Large"
        : "400 Bad Request";
    socket.end(
      [
        `HTTP/1.1 ${status}`,
        "Connection: close",
        "Content-Length: 0",
        "Cache-Control: no-store",
        `Content-Security-Policy: ${lockedDownPolicy()}`,
        "",
        "",
      ].join("\r\n"),
    );
  });
};
