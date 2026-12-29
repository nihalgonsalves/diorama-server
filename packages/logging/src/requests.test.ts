import { getLogger } from "@logtape/logtape";
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { expect, it } from "vitest";

import { answerFailureWithoutLogging, logRequests } from "./requests.ts";
import { captureLogs } from "./testing.ts";

const secret = "what-only-the-person-may-see";

it("requests are logged by route, without what their URLs hold", async () => {
  const lines = captureLogs();
  const logger = getLogger("diorama");
  const app = new Hono();
  app.onError(answerFailureWithoutLogging);
  app.use(logRequests({ logger, successLevelOf: () => "info" }));
  app.get("/", (c) => c.text(""));
  app.get("/files/:name", (c) => {
    logger.info("Reading a file");
    return c.text("");
  });
  app.get("/refused/:name", () => {
    throw new HTTPException(403, { message: secret });
  });
  app.get("/broken/:name", () => {
    throw new Error("The disk is full");
  });
  app.get("/waiting/:name", (c) => {
    c.req.raw.signal.throwIfAborted();
    return c.text("");
  });
  app.all("*", async (c) => c.notFound());

  for (const route of ["files", "refused", "broken", "missing"]) {
    await app.request(`/${route}/${secret}?token=${secret}`);
  }

  await app.request("/");
  const clientGone = AbortSignal.abort("Client connection prematurely closed.");
  await app.request("/waiting/file", { signal: clientGone });
  await app.request("/broken/file", { signal: clientGone });

  const [reading, read, refused, broken, missing, root, abandoned, brokenOnceAbandoned] = lines;
  expect(lines).toHaveLength(8);
  expect(lines.join("")).not.toContain(secret);
  expect(read).toContain('"route":"/files/:name","status":200');
  const requestId = /"requestId":"([^"]+)"/;
  expect(requestId.exec(reading ?? "")?.[1]).toBeDefined();
  expect(requestId.exec(reading ?? "")?.[1]).toBe(requestId.exec(read ?? "")?.[1]);
  expect(refused).toMatch(/"level":"INFO".*"status":403/);
  expect(broken).toMatch(/"level":"ERROR".*"status":500.*The disk is full/);
  expect(missing).toMatch(/"level":"INFO".*"status":404/);
  expect(root).toContain('"route":"/","status":200');
  expect(abandoned).toMatch(/"level":"INFO".*"status":499/);
  expect(brokenOnceAbandoned).toMatch(/"level":"ERROR".*"status":500/);
});
