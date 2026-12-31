import { type TypeId, typeId } from "@diorama-server/core/type-ids";
import { useTestDatabase } from "@diorama-server/storage-postgres/testing";
import { EXTENSION_ID, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";

import {
  config,
  connect,
  createTestOAuthClient,
  signInToApp,
  signInToMcp,
  startServer,
  structured,
} from "../test/testing.ts";

import { viewToolName } from "./shared/api.ts";
import { dioramaWithFilesSchema, linkedDioramaListSchema } from "./shared/diorama-tools.ts";
import { linkedSpaceListSchema, moveDioramaOutputSchema } from "./shared/moving.ts";
import { moveHash } from "./shared/share-hash.ts";

const getDb = useTestDatabase();

const alice = "alice@example.com";
const bob = "bob@example.com";

let appFetch: typeof fetch;

beforeEach(async () => {
  await getDb().$client.query("truncate users, orgs cascade");
  appFetch = await startServer(getDb);
});

const promptSchema = z.object({
  message: z.string(),
  requestedSchema: z.object({
    properties: z.object({
      space_id: z.object({
        oneOf: z.array(z.object({ const: z.string(), title: z.string() })),
        default: z.string().optional(),
      }),
    }),
  }),
});

type Prompt = z.infer<typeof promptSchema>;
type Answer = { action: "accept"; content: { space_id: string } } | { action: "decline" };

const connectAs = async (
  email: string,
  { allowed = false, answer }: { allowed?: boolean; answer?: (prompt: Prompt) => Answer } = {},
) => {
  const oauthClient = createTestOAuthClient();
  await signInToMcp(
    appFetch,
    oauthClient,
    email,
    undefined,
    allowed ? { shares_from_chat: "on" } : {},
  );
  const client = await connect(oauthClient, appFetch, {
    capabilities: {
      extensions: { [EXTENSION_ID]: { mimeTypes: [RESOURCE_MIME_TYPE] } },
      ...(answer ? { elicitation: { form: {} } } : {}),
    },
    versionNegotiation: { mode: "auto" },
  });
  if (answer) {
    client.setRequestHandler("elicitation/create", ({ params }) =>
      answer(promptSchema.parse(params)),
    );
  }
  return client;
};

type Client = Awaited<ReturnType<typeof connectAs>>;

const createSpace = async (email: string, name: string) => {
  const { browse, principal } = await signInToApp(appFetch, email);
  const id = typeId("spc", crypto.randomUUID());
  const { response } = await browse(
    new URL(`/api/orgs/${typeId("org", principal.orgId)}/spaces`, config.publicUrl),
    {
      method: "POST",
      body: JSON.stringify({ space_id: id, name, audience: { type: "everyone" } }),
      headers: { "sec-fetch-site": "same-origin", "content-type": "application/json" },
    },
  );
  expect(response.status).toBe(204);
  return id;
};

const publishAs = async (client: Client) =>
  (
    await structured(dioramaWithFilesSchema, client, "create_diorama", {
      content: "<title>Plan</title>",
    })
  ).diorama;

const spaceIdOf = async (client: Client, diorama_id: string) =>
  (await structured(dioramaWithFilesSchema, client, "open_diorama", { diorama_id })).diorama
    .space_id;

const move = async (client: Client, args: Record<string, unknown>) =>
  structured(moveDioramaOutputSchema, client, "move_diorama", args);

const choosing = (spaceId: TypeId<"spc">) => (): Answer => ({
  action: "accept",
  content: { space_id: spaceId },
});

const viewMove = async (client: Client, diorama_id: string, to: Record<string, unknown>) =>
  client.callTool({
    name: viewToolName(["moving", "move"]),
    arguments: { diorama_id, to },
  });

it("agents find spaces, and dioramas in them", async () => {
  const id = await createSpace(alice, "Handbook");
  const client = await connectAs(alice, { allowed: true, answer: choosing(id) });
  const diorama = await publishAs(client);
  await move(client, { diorama_id: diorama.id });

  const bobs = await connectAs(bob);
  const { spaces } = await structured(linkedSpaceListSchema, bobs, "list_spaces", {});
  expect(spaces).toMatchObject([{ id, name: "Handbook", dioramas: 1 }]);
  const found = async (args: Record<string, unknown>) =>
    structured(linkedDioramaListSchema, bobs, "list_dioramas", args);
  await expect(found({})).resolves.toMatchObject({ dioramas: [] });
  await expect(found({ scope: "all", query: "plan" })).resolves.toMatchObject({
    dioramas: [{ id: diorama.id, role: "manager", space_id: id }],
  });
  await expect(found({ space_id: id })).resolves.toMatchObject({
    space: { id, name: "Handbook" },
    list_url: spaces[0]?.url,
    dioramas: [{ id: diorama.id }],
  });

  const missing = await bobs.callTool({
    name: "list_dioramas",
    arguments: { space_id: typeId("spc", crypto.randomUUID()) },
  });
  expect(missing.isError).toBe(true);
});

describe("moving from chat", () => {
  it("an allowed app asks which space, and moves the diorama there", async () => {
    const [handbook, projects] = [
      await createSpace(alice, "Handbook"),
      await createSpace(alice, "Projects"),
    ];
    const prompts: Prompt[] = [];
    const client = await connectAs(alice, {
      allowed: true,
      answer: (prompt) => {
        prompts.push(prompt);
        return choosing(handbook)();
      },
    });
    const { id } = await publishAs(client);
    await expect(move(client, { diorama_id: id, space_id: projects })).resolves.toMatchObject({
      status: "moved",
      space_id: handbook,
    });
    expect(prompts).toHaveLength(1);
    expect(prompts[0]?.message).toContain("Move “Plan” to a space?");
    expect(prompts[0]?.requestedSchema.properties.space_id).toMatchObject({
      oneOf: [{ const: handbook }, { const: projects }],
      default: projects,
    });
    await expect(spaceIdOf(client, id)).resolves.toBe(handbook);
  });

  it("nothing moves if the user declines", async () => {
    await createSpace(alice, "Handbook");
    const client = await connectAs(alice, {
      allowed: true,
      answer: () => ({ action: "decline" }),
    });
    const { id } = await publishAs(client);
    await expect(move(client, { diorama_id: id })).resolves.toMatchObject({ status: "not-moved" });
    await expect(spaceIdOf(client, id)).resolves.toBeUndefined();
  });

  it("an app without the permission, or without prompts, gives a link", async () => {
    const spaceId = await createSpace(alice, "Handbook");
    for (const client of [
      await connectAs(alice, { answer: choosing(spaceId) }),
      await connectAs(alice, { allowed: true }),
    ]) {
      const { id, url } = await publishAs(client);
      await expect(move(client, { diorama_id: id })).resolves.toMatchObject({
        status: "not-moved",
        move_url: `${url}${moveHash}`,
      });
      await expect(spaceIdOf(client, id)).resolves.toBeUndefined();
    }
  });

  it("an allowed app moves a diorama from one space to another", async () => {
    const [handbook, projects] = [
      await createSpace(alice, "Handbook"),
      await createSpace(alice, "Projects"),
    ];
    let chosen = handbook;
    const client = await connectAs(alice, { allowed: true, answer: () => choosing(chosen)() });
    const { id } = await publishAs(client);
    await move(client, { diorama_id: id });
    chosen = projects;
    await expect(move(client, { diorama_id: id })).resolves.toMatchObject({ status: "moved" });
    await expect(spaceIdOf(client, id)).resolves.toBe(projects);
  });

  it("the view moves only for an allowed app, into a space and back out", async () => {
    const spaceId = await createSpace(alice, "Handbook");
    const needsBrowser = { isError: true, structuredContent: { code: "NEEDS_BROWSER" } };
    const toSpace = { type: "space", space_id: spaceId };
    const toOwnLibrary = { type: "own-library" };

    const unallowed = await connectAs(alice);
    const client = await connectAs(alice, { allowed: true });
    const { id } = await publishAs(client);
    const destinationsOf = async (viewer: Client) =>
      viewer.callTool({
        name: viewToolName(["moving", "destinations"]),
        arguments: { diorama_id: id },
      });
    await expect(destinationsOf(unallowed)).resolves.toMatchObject(needsBrowser);
    await expect(viewMove(unallowed, id, toSpace)).resolves.toMatchObject(needsBrowser);

    await expect(destinationsOf(client)).resolves.toMatchObject({
      structuredContent: { spaces: [{ id: spaceId }] },
    });
    expect((await viewMove(client, id, toSpace)).isError).toBeFalsy();
    // As when the first answer was lost.
    expect((await viewMove(client, id, toSpace)).isError).toBeFalsy();
    await expect(spaceIdOf(client, id)).resolves.toBe(spaceId);
    await expect(destinationsOf(client)).resolves.toMatchObject({
      structuredContent: { current_space_id: spaceId },
    });

    await expect(viewMove(unallowed, id, toOwnLibrary)).resolves.toMatchObject(needsBrowser);
    await expect(spaceIdOf(client, id)).resolves.toBe(spaceId);
    expect((await viewMove(client, id, toOwnLibrary)).isError).toBeFalsy();
    await expect(spaceIdOf(client, id)).resolves.toBeUndefined();
  });

  it("nobody moves a diorama that they only edit or can't open", async () => {
    const spaceId = await createSpace(bob, "Handbook");
    const { id } = await publishAs(await connectAs(alice));
    const bobs = await connectAs(bob, { allowed: true, answer: choosing(spaceId) });
    const result = await bobs.callTool({ name: "move_diorama", arguments: { diorama_id: id } });
    expect(result.isError).toBe(true);
  });
});
