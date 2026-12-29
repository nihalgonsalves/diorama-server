import { localhostAllowedHostnames } from "@modelcontextprotocol/server";
import { defineMiddleware } from "hono/handler";
import { secureHeaders } from "hono/secure-headers";

import type { Config } from "../config.ts";

const isLocalHost = (hostname: string) =>
  localhostAllowedHostnames().includes(hostname) || hostname.endsWith(".localhost");

export const defaultSecurityHeaders = (config: Config) =>
  secureHeaders({
    /**
     * HSTS ignores ports: on a local host it would upgrade every other local server, and MCP
     * clients' http://localhost redirect URIs. It leaves subdomains alone, which may not be ours.
     */
    strictTransportSecurity:
      config.publicUrl.protocol === "https:" && !isLocalHost(config.publicUrl.hostname)
        ? "max-age=31536000"
        : false,
    overwrite: false,
    contentSecurityPolicy: {
      defaultSrc: ["'none'"],
      baseUri: ["'none'"],
      formAction: ["'none'"],
      frameAncestors: ["'none'"],
    },
    permissionsPolicy: {
      camera: false,
      microphone: false,
      geolocation: false,
      payment: false,
      usb: false,
    },
    xFrameOptions: "DENY",
  });

/** For pages a sign-in popup passes through: its opener waits for it to come back. */
export const keepOpener = defineMiddleware(async (c, next) => {
  await next();
  c.res.headers.set("cross-origin-opener-policy", "unsafe-none");
});
