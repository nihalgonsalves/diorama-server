import type { Email } from "@diorama-server/core/email/email-sender";
import { publishTestPage } from "@diorama-server/core/testing";
import { typeId } from "@diorama-server/core/type-ids";
import { createPostgresStores } from "@diorama-server/storage-postgres/stores";
import { useTestDatabase } from "@diorama-server/storage-postgres/testing";
import { beforeAll, expect, inject, it } from "vitest";

import {
  config as singleConfig,
  dexAsGoogle,
  hostedTestEnv,
  signInToApp,
  startServer,
} from "../test/testing.ts";

import { parseConfig } from "./config.ts";
import { acceptedInvitationSchema, inviteResultSchema } from "./shared/invitations.ts";

const getDb = useTestDatabase();
const config = parseConfig(hostedTestEnv(dexAsGoogle(inject("oidcIssuer"))));

const emails: Email[] = [];
let appFetch: typeof fetch;
beforeAll(async () => {
  appFetch = await startServer(getDb, config, undefined, undefined, async (email) => {
    emails.push(email);
    return "accepted";
  });
});

const signIn = async (fetchFn: typeof fetch, login: string) => {
  const { browse, principal } = await signInToApp(fetchFn, login);
  const post = async (path: string, body: unknown) =>
    (
      await browse(new URL(path, config.publicUrl), {
        method: "POST",
        headers: { "sec-fetch-site": "same-origin", "content-type": "application/json" },
        body: JSON.stringify(body),
      })
    ).response;
  return { principal, post };
};

const linkIn = ({ text }: Email | undefined = { to: "", subject: "", html: "", text: "" }) =>
  /\/invitations\/(\S+)/.exec(text)?.[1] ?? "";

const oneClick = {
  method: "POST",
  headers: {
    "sec-fetch-site": "cross-site",
    "content-type": "application/x-www-form-urlencoded",
  },
  body: "List-Unsubscribe=One-Click",
};

it("stops invitations to an address from its mail app, after it accepted one", async () => {
  const [owner, guest] = await Promise.all([
    signIn(appFetch, "alice@example.com"),
    signIn(appFetch, "bob@example.com"),
  ]);
  const diorama = await publishTestPage(createPostgresStores(getDb()), owner.principal);
  const invite = async () => {
    const response = await owner.post(`/api/dioramas/${typeId("dio", diorama.id)}/invitations`, {
      emails: ["Carol@example.com"],
      role: "viewer",
    });
    return inviteResultSchema.parse(await response.json()).unsent;
  };

  await expect(invite()).resolves.toStrictEqual([]);
  const [email] = emails;
  expect(email?.subject).toContain("alice@example.com");
  const accepted = await guest.post("/api/invitations/accept", { token: linkIn(email) });
  expect(acceptedInvitationSchema.parse(await accepted.json()).outcome).toBe("accepted");

  const unsubscribeUrl = /<(.+)>/.exec(email?.headers?.["List-Unsubscribe"] ?? "")?.[1] ?? "";
  const forged = new URL(unsubscribeUrl);
  forged.searchParams.set("token", "forged");
  expect((await appFetch(forged, oneClick)).status).toBe(400);
  expect((await appFetch(unsubscribeUrl)).status).toBe(200);
  await expect(invite()).resolves.toStrictEqual([]);

  expect((await appFetch(unsubscribeUrl, oneClick)).status).toBe(200);
  await expect(invite()).resolves.toStrictEqual(["Carol@example.com"]);
  expect(emails).toHaveLength(2);
});

it("offers no invitations with one organization", async () => {
  await getDb().$client.query("truncate users, orgs cascade");
  const singleFetch = await startServer(getDb, singleConfig);
  const { principal, post } = await signIn(singleFetch, "alice@example.com");
  const diorama = await publishTestPage(createPostgresStores(getDb()), principal);

  const invited = await post(`/api/dioramas/${typeId("dio", diorama.id)}/invitations`, {
    emails: ["carol@example.com"],
    role: "viewer",
  });
  expect(invited.status).toBe(404);
  expect((await post("/api/invitations/accept", { token: "token" })).status).toBe(404);
  expect(
    (await singleFetch(new URL("/unsubscribe?token=token", config.publicUrl), oneClick)).status,
  ).toBe(404);
});
