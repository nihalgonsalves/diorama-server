import { type TypeId, typeId } from "@diorama-server/core/type-ids";
import { useTestDatabase } from "@diorama-server/storage-postgres/testing";
import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";

import {
  config,
  connect,
  createBrowser,
  createTestOAuthClient,
  signInToApp,
  signInToMcp,
  startServer,
  structured,
} from "../test/testing.ts";

import { dioramaWithFilesSchema } from "./shared/diorama-tools.ts";
import { moveDestinationsSchema } from "./shared/moving.ts";
import { spaceListSchema } from "./shared/spaces.ts";

const getDb = useTestDatabase();

const alice = "alice@example.com";
const bob = "bob@example.com";

type Browse = Awaited<ReturnType<typeof signInToApp>>["browse"];

let appFetch: typeof fetch;

beforeEach(async () => {
  await getDb().$client.query("truncate users, orgs cascade");
  appFetch = await startServer(getDb);
});

const appUrl = (path: string) => new URL(path, config.publicUrl);
const everyone = { type: "everyone" } as const;
const handbook = { name: "Handbook", audience: everyone };

const send = async (browse: Browse, method: string, path: string, body?: unknown) =>
  (
    await browse(appUrl(`/api${path}`), {
      method,
      ...(body !== undefined && { body: JSON.stringify(body) }),
      headers: { "sec-fetch-site": "same-origin", "content-type": "application/json" },
    })
  ).response;

const newSpaceId = () => typeId("spc", crypto.randomUUID());

const spacesPath = (orgId: string) => `/orgs/${typeId("org", orgId)}/spaces`;

const errorSchema = z.object({ code: z.string() });

const answerOf = async (response: Response) => ({
  status: response.status,
  code: response.ok ? undefined : errorSchema.parse(await response.json()).code,
});

const signInAsAdmin = async () => {
  const { browse, principal } = await signInToApp(appFetch, alice);
  const path = spacesPath(principal.orgId);
  return { browse, orgId: principal.orgId, path };
};

const listedIn = async (response: Response) => {
  expect(response.ok).toBe(true);
  return spaceListSchema.parse(await response.json());
};

const createHandbook = async ({ browse, path }: Awaited<ReturnType<typeof signInAsAdmin>>) => {
  const id = newSpaceId();
  const response = await send(browse, "POST", path, { space_id: id, ...handbook });
  expect(response.status).toBe(204);
  return id;
};

const requestsFor = (path: string, spaceId: TypeId<"spc">) => [
  { method: "GET", path, body: undefined },
  { method: "POST", path, body: { space_id: newSpaceId(), name: "New", audience: everyone } },
  { method: "PATCH", path: `${path}/${spaceId}`, body: { name: "New" } },
];

const answersTo = async (browse: Browse, path: string, spaceId: TypeId<"spc">) => {
  const answers = [];
  for (const { method, path: requested, body } of requestsFor(path, spaceId)) {
    answers.push(await answerOf(await send(browse, method, requested, body)));
  }
  return answers;
};

const notFound = { status: 404, code: "NOT_FOUND" };
const allNotFound = [notFound, notFound, notFound];
const onlyCreated = [notFound, { status: 204, code: undefined }, notFound];
const unauthorized = { status: 401, code: "UNAUTHORIZED" };

describe("who can manage an org's spaces", () => {
  it("an admin can read and change them", async () => {
    const admin = await signInAsAdmin();
    const spaceId = await createHandbook(admin);
    await expect(answersTo(admin.browse, admin.path, spaceId)).resolves.toStrictEqual([
      { status: 200, code: undefined },
      { status: 204, code: undefined },
      { status: 204, code: undefined },
    ]);
  });

  it("members can only create them, and people signed out are asked to sign in", async () => {
    const admin = await signInAsAdmin();
    const spaceId = await createHandbook(admin);
    const { browse } = await signInToApp(appFetch, bob);
    await expect(answersTo(browse, admin.path, spaceId)).resolves.toStrictEqual(onlyCreated);
    await expect(answersTo(createBrowser(appFetch), admin.path, spaceId)).resolves.toStrictEqual([
      unauthorized,
      unauthorized,
      unauthorized,
    ]);
  });

  it("an admin who lost the role since they signed in can only create them", async () => {
    const admin = await signInAsAdmin();
    const spaceId = await createHandbook(admin);
    await getDb().$client.query("update memberships set role = 'member'");
    await expect(answersTo(admin.browse, admin.path, spaceId)).resolves.toStrictEqual(onlyCreated);
  });

  it("another org's admin gets the answer for something missing", async () => {
    const admin = await signInAsAdmin();
    const spaceId = await createHandbook(admin);
    const otherPath = spacesPath(crypto.randomUUID());
    await expect(answersTo(admin.browse, otherPath, spaceId)).resolves.toStrictEqual(allNotFound);
  });

  it("an app can only list them, not even an admin's can change them", async () => {
    const admin = await signInAsAdmin();
    const oauthClient = createTestOAuthClient();
    await signInToMcp(appFetch, oauthClient, alice);
    const response = await appFetch(appUrl(`/api${admin.path}`), {
      headers: { authorization: `Bearer ${oauthClient.accessToken() ?? ""}` },
    });
    expect(response.status).toBe(401);

    const client = await connect(oauthClient, appFetch);
    const { tools } = await client.listTools();
    await client.close();
    expect(tools.filter(({ name }) => name.includes("space"))).toMatchObject([
      { name: "list_spaces" },
    ]);
  });

  it("another site can't make an admin's browser do it", async () => {
    const { browse, path } = await signInAsAdmin();
    const { response } = await browse(appUrl(`/api${path}`), {
      method: "POST",
      body: JSON.stringify({ space_id: newSpaceId(), ...handbook }),
      headers: { "sec-fetch-site": "cross-site", "content-type": "application/json" },
    });
    expect(response.status).toBe(403);
    expect((await listedIn(await send(browse, "GET", path))).spaces).toStrictEqual([]);
  });
});

it("changing only the audience keeps the name, and an empty change is refused", async () => {
  const admin = await signInAsAdmin();
  const spaceId = await createHandbook(admin);
  const { groups } = await listedIn(await send(admin.browse, "GET", admin.path));
  const admins = groups.find(({ name }) => name === "admins");
  expect(admins).toMatchObject({ people: 1, includes_you: true });
  const audience = { type: "group", group_id: admins?.id };
  const path = `${admin.path}/${spaceId}`;

  expect((await send(admin.browse, "PATCH", path, { audience })).status).toBe(204);
  const { spaces } = await listedIn(await send(admin.browse, "GET", admin.path));
  expect(spaces).toMatchObject([{ id: spaceId, name: "Handbook", audience }]);
  await expect(answerOf(await send(admin.browse, "PATCH", path, {}))).resolves.toStrictEqual({
    status: 400,
    code: "BAD_REQUEST",
  });
});

it.each([" ", "\u200B\u2800", "a\0b", "a\uD800b", "a".repeat(81)])(
  "refuses the name %j",
  async (name) => {
    const { browse, path } = await signInAsAdmin();
    await expect(
      answerOf(
        await send(browse, "POST", path, { space_id: newSpaceId(), name, audience: everyone }),
      ),
    ).resolves.toStrictEqual({ status: 400, code: "BAD_REQUEST" });
  },
);

const publishAs = async (login: string) => {
  const oauthClient = createTestOAuthClient();
  await signInToMcp(appFetch, oauthClient, login);
  const client = await connect(oauthClient, appFetch);
  const { diorama } = await structured(dioramaWithFilesSchema, client, "create_diorama", {
    content: "<title>Plan</title>",
  });
  await client.close();
  return diorama.id;
};

describe("moving a diorama from the browser", () => {
  it("offers the spaces a person can use, and moves it there and back", async () => {
    const admin = await signInAsAdmin();
    const spaceId = await createHandbook(admin);
    const { browse } = await signInToApp(appFetch, bob);
    const id = await publishAs(bob);
    const destinations = async (as: Browse) => send(as, "GET", `/dioramas/${id}/destinations`);
    const move = async (as: Browse, to: unknown) =>
      answerOf(await send(as, "PUT", `/dioramas/${id}/owner`, { to }));
    const into = { type: "space", space_id: spaceId };

    await expect(answerOf(await destinations(admin.browse))).resolves.toStrictEqual(notFound);
    await expect(move(admin.browse, into)).resolves.toStrictEqual(notFound);
    const offered = moveDestinationsSchema.parse(await (await destinations(browse)).json());
    expect(offered.spaces).toMatchObject([{ id: spaceId }]);
    expect(offered.current_space_id).toBeUndefined();

    await expect(move(browse, { type: "space", space_id: newSpaceId() })).resolves.toStrictEqual({
      status: 409,
      code: "SPACE_NOT_USABLE",
    });
    await expect(move(browse, into)).resolves.toStrictEqual({ status: 204, code: undefined });
    await expect((await destinations(admin.browse)).json()).resolves.toMatchObject({
      current_space_id: spaceId,
    });
    await expect(move(admin.browse, { type: "own-library" })).resolves.toStrictEqual({
      status: 204,
      code: undefined,
    });
    await expect(move(browse, into)).resolves.toStrictEqual(notFound);
  });
});
