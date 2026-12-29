import { once } from "node:events";

import { generateSecret, verifyPkceS256 } from "@diorama-server/core/crypto/secrets";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { z } from "zod";

import { githubIssuer } from "../src/oauth/github.ts";

type Email = { email: string; primary: boolean; verified: boolean };

type Person = { id: number; login: string; emails: Email[]; emailScope: "granted" | "removed" };

const authorizeSchema = z.object({
  client_id: z.string(),
  redirect_uri: z.url(),
  state: z.string(),
  scope: z.string(),
  code_challenge: z.string(),
  code_challenge_method: z.literal("S256"),
  prompt: z.string().optional(),
});

const tokenRequestSchema = z.object({
  grant_type: z.literal("authorization_code"),
  client_id: z.string(),
  client_secret: z.string(),
  code: z.string(),
  redirect_uri: z.string(),
  code_verifier: z.string(),
});

export const startFakeGitHub = async ({
  clientId,
  clientSecret,
  hostname = "127.0.0.1",
  port = 0,
}: {
  clientId: string;
  clientSecret: string;
  hostname?: string;
  port?: number;
}) => {
  const people = new Map<number, Person>();
  const codes = new Map<string, z.infer<typeof authorizeSchema> & { personId: number }>();
  const accessTokens = new Map<string, number>();
  const authorizations: z.infer<typeof authorizeSchema>[] = [];
  let signedInId: number | undefined;

  const personIdFor = (login: string) => {
    const known = people.values().find((person) => person.login === login);
    if (known) return known.id;
    const [id = 0] = crypto.getRandomValues(new Uint32Array(1));
    const emails = [{ email: `${login}@example.com`, primary: true, verified: true }];
    people.set(id, { id, login, emails, emailScope: "granted" });
    return id;
  };

  const app = new Hono();

  app.get("/login/oauth/authorize", (c) => {
    const request = authorizeSchema.parse(c.req.query());
    const login = getCookie(c, "login");
    const personId = login === undefined ? signedInId : personIdFor(login);
    if (personId === undefined || request.client_id !== clientId) return c.text("Refused", 400);
    authorizations.push(request);
    const code = generateSecret();
    codes.set(code, { ...request, personId });
    const callback = new URL(request.redirect_uri);
    callback.search = new URLSearchParams({
      code,
      state: request.state,
      iss: githubIssuer,
    }).toString();
    return c.redirect(callback.href);
  });

  // GitHub answers token errors with status 200.
  app.post("/login/oauth/access_token", async (c) => {
    const request = tokenRequestSchema.parse(await c.req.parseBody());
    if (request.client_id !== clientId || request.client_secret !== clientSecret) {
      return c.json({ error: "incorrect_client_credentials" });
    }
    const authorization = codes.get(request.code);
    codes.delete(request.code);
    if (
      !authorization ||
      authorization.redirect_uri !== request.redirect_uri ||
      !verifyPkceS256(request.code_verifier, authorization.code_challenge)
    ) {
      return c.json({ error: "bad_verification_code" });
    }
    const accessToken = `gho_${generateSecret()}`;
    accessTokens.set(accessToken, authorization.personId);
    return c.json({
      access_token: accessToken,
      token_type: "bearer",
      scope: authorization.scope,
      expires_in: 28_800,
      refresh_token: `ghr_${generateSecret()}`,
      refresh_token_expires_in: 15_897_600,
    });
  });

  const personOf = (authorization: string | undefined) =>
    people.get(accessTokens.get(authorization?.replace(/^Bearer /, "") ?? "") ?? 0);

  app.get("/user", (c) => {
    const person = personOf(c.req.header("authorization"));
    if (!person) return c.json({ message: "Bad credentials" }, 401);
    return c.json({
      id: person.id,
      login: person.login,
      name: "A name anyone can choose",
      email: "public@example.com",
    });
  });

  app.get("/user/emails", (c) => {
    const person = personOf(c.req.header("authorization"));
    if (!person) return c.json({ message: "Bad credentials" }, 401);
    if (person.emailScope === "removed") return c.json({ message: "Not Found" }, 404);
    return c.json(person.emails);
  });

  const server = serve({ fetch: app.fetch, port, hostname });
  if (!server.listening) await once(server, "listening");
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("GitHub isn't on TCP");

  return {
    url: `http://127.0.0.1:${address.port}`,
    authorizations,
    signInAs: (person: Partial<Person> & Pick<Person, "id" | "login">) => {
      people.set(person.id, { emails: [], emailScope: "granted", ...person });
      signedInId = person.id;
    },
    close: () => {
      server.close();
    },
  };
};
