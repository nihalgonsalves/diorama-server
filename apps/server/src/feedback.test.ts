import type { OrgRole } from "@diorama-server/core/auth/principal";
import {
  createFeedbackAdminService,
  feedbackRateLimit,
} from "@diorama-server/core/feedback/feedback-service";
import { createSpaceService } from "@diorama-server/core/orgs/space-service";
import { type TypeId, typeId } from "@diorama-server/core/type-ids";
import { captureLogs } from "@diorama-server/logging/testing";
import { createPostgresStores } from "@diorama-server/storage-postgres/stores";
import { useTestDatabase } from "@diorama-server/storage-postgres/testing";
import { EXTENSION_ID, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { beforeEach, describe, expect, inject, it } from "vitest";
import { z } from "zod";

import {
  callTool,
  config as defaultConfig,
  connect,
  createTestOAuthClient,
  dexAsGoogle,
  firstText,
  hostedTestEnv,
  signInToApp,
  signInToMcp,
  startServer,
  structured,
} from "../test/testing.ts";

import { parseConfig } from "./config.ts";
import { createFeedbackData } from "./routes/admin-page.ts";
import {
  maxNoteLength,
  submitFeedbackOutputSchema,
  submitViewFeedbackOutputSchema,
  viewFeedbackStatusSchema,
} from "./shared/feedback.ts";

const getDb = useTestDatabase();
const logs = captureLogs();

const alice = "alice@example.com";
const bob = "bob@example.com";
const toolName = "submit_server_feedback";

const config = { ...defaultConfig, feedbackEnabled: true };

const query = async (text: string, values?: unknown[]) =>
  (await getDb().$client.query(text, values)).rows as unknown[];

let appFetch: typeof fetch;

beforeEach(async () => {
  await query("truncate users, orgs, feedback_reports cascade");
  appFetch = await startServer(getDb, config);
});

const basic = {
  kind: "broken",
  summary: "Opening a page a second time failed",
  impact: "blocked",
  tool: "open_diorama",
};
const details = "The page is called Tea\u200B plans";
const withDetails = { ...basic, personal_details: details };

const diagnostics = {
  host_name: "Claude",
  host_version: "1.0.0",
  host_capabilities: ["serverTools", "openLinks"],
  display_mode: "inline",
  theme: "dark",
  view_width: 600,
  view_height: 400,
  user_agent: "Mozilla/5.0",
  framed_in: ["https://claudemcpcontent.com", "https://claude.ai"],
};
const fromView = { view_error: "frame-origin-refused", note: "It stayed blank", diagnostics };

const withDiagnostics = (changes: Record<string, unknown>) => ({
  ...fromView,
  diagnostics: { ...diagnostics, ...changes },
});

type Answer = "accept" | "decline" | "cancel";

const connectAs = async (
  login: string,
  {
    answer,
    content = {},
    allowed = true,
    mcpApps = false,
    serverFetch = appFetch,
  }: {
    answer?: Answer;
    content?: Record<string, string>;
    allowed?: boolean;
    mcpApps?: boolean;
    serverFetch?: typeof fetch;
  } = {},
) => {
  const oauthClient = createTestOAuthClient();
  await signInToMcp(
    serverFetch,
    oauthClient,
    login,
    undefined,
    allowed ? { sends_feedback: "on" } : {},
  );
  const client = await connect(oauthClient, serverFetch, {
    capabilities: {
      ...(answer && { elicitation: { form: {} } }),
      ...(mcpApps && { extensions: { [EXTENSION_ID]: { mimeTypes: [RESOURCE_MIME_TYPE] } } }),
    },
    versionNegotiation: { mode: "auto" },
  });
  const prompts: string[] = [];
  if (answer) {
    client.setRequestHandler("elicitation/create", ({ params }) => {
      prompts.push(params.message);
      return { action: answer, content };
    });
  }
  const submit = async (args: Record<string, unknown>) =>
    structured(submitFeedbackOutputSchema, client, toolName, args);
  return { client, oauthClient, prompts, submit };
};

const connectView = async (login: string, options: Parameters<typeof connectAs>[1] = {}) => {
  const connected = await connectAs(login, { mcpApps: true, ...options });
  const { client } = connected;
  return {
    ...connected,
    status: async () => structured(viewFeedbackStatusSchema, client, "view_feedback_status", {}),
    send: async (report: Record<string, unknown> = fromView) =>
      structured(submitViewFeedbackOutputSchema, client, "view_feedback_submit", report),
  };
};

const storedReports = async () =>
  z
    .array(z.looseObject({ id: z.uuid(), client_capabilities: z.array(z.string()).nullable() }))
    .parse(await query("select * from feedback_reports order by id"));

const storedDetails = async () => query("select * from feedback_details");

const answerAgain = async (
  accessToken: string | undefined,
  requestState: string | undefined,
  content: Record<string, unknown> = {},
) => {
  const response = await appFetch(config.mcpUrl, {
    method: "POST",
    headers: {
      authorization: `Bearer ${accessToken ?? ""}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2026-07-28",
      "mcp-method": "tools/call",
      "mcp-name": toolName,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: toolName,
        arguments: withDetails,
        inputResponses: { "share-details": { action: "accept", content } },
        requestState,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientInfo": { name: "retrying", version: "0.0.0" },
          "io.modelcontextprotocol/clientCapabilities": { elicitation: { form: {} } },
        },
      },
    }),
  });
  return response.text();
};

const sendReport = async () => {
  const { submit, oauthClient } = await connectAs(bob);
  await submit(basic);
  const [report] = await storedReports();
  return { id: typeId("fbk", report?.id ?? ""), oauthClient };
};

const deleteAs = async (
  login: string,
  id: TypeId<"fbk">,
  { orgId, serverFetch = appFetch }: { orgId?: string; serverFetch?: typeof fetch } = {},
) => {
  const { browse, principal } = await signInToApp(serverFetch, login);
  const path = `/api/orgs/${typeId("org", orgId ?? principal.orgId)}/feedback/${id}`;
  const { response } = await browse(new URL(path, config.publicUrl), {
    method: "DELETE",
    headers: { "sec-fetch-site": "same-origin" },
  });
  return response.status;
};

describe("an agent that reports a problem", () => {
  it("sends a report that holds nothing about the person, without asking them", async () => {
    const { submit, prompts } = await connectAs(alice, { answer: "accept" });
    logs.splice(0);
    await expect(submit(basic)).resolves.toMatchObject({ status: "sent" });
    expect(prompts).toStrictEqual([]);

    const [report, ...others] = await storedReports();
    expect(others).toStrictEqual([]);
    expect(Object.keys(report ?? {}).toSorted()).toStrictEqual([
      "client_capabilities",
      "client_name",
      "client_version",
      "created_at",
      "id",
      "report",
      "server_version",
    ]);
    expect(report).toMatchObject({
      client_name: "integration-test",
      client_version: "0.0.0",
      client_capabilities: ["form-prompts"],
      report: { type: "agent", ...basic },
    });
    await expect(storedDetails()).resolves.toStrictEqual([]);

    const logged = logs.join("");
    expect(logged).toContain("Request answered");
    expect(logged).not.toContain(report?.id);
    expect(logged).not.toContain(typeId("fbk", report?.id ?? ""));
    expect(logged).not.toContain(basic.summary);
  });

  it("shares personal details once the person accepts a form that shows them", async () => {
    const { submit, prompts } = await connectAs(alice, { answer: "accept" });
    await expect(submit(withDetails)).resolves.toMatchObject({ status: "sent-with-details" });
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toMatch(
      /^Share personal details with the admins of .+\?\n\nThe admins of .+ will see /,
    );
    expect(prompts[0]).toMatch(/\n\n---\n\nThe page is called Tea\[U\+200B\] plans$/);
    expect(prompts[0]).toContain("your name, your email, and your app’s user agent");
    expect(prompts[0]).toContain("90 days");

    const [report, ...others] = await storedReports();
    expect(others).toStrictEqual([]);
    expect(JSON.stringify(report)).not.toContain("Tea");
    await expect(storedDetails()).resolves.toMatchObject([
      { report_id: report?.id, details, note: null },
    ]);
  });

  it("stores the person's note, and doesn't tell the agent about it", async () => {
    const note = "It happens with every page";
    const withNote = await connectAs(alice, { answer: "accept", content: { note: ` ${note}\n` } });
    const withoutNote = await connectAs(bob, { answer: "accept", content: { note: "  " } });
    const answered = await withNote.submit(withDetails);
    await expect(withoutNote.submit(withDetails)).resolves.toStrictEqual(answered);
    expect(answered.status).toBe("sent-with-details");
    await expect(
      query("select note from feedback_details order by report_id"),
    ).resolves.toStrictEqual([{ note }, { note: null }]);
  });

  it.each([
    ["too long", "a".repeat(maxNoteLength + 1)],
    ["not storable", "a\0b"],
    ["not text", 1],
  ])("discards personal details if the note is %s", async (_, note) => {
    const { client, oauthClient, submit } = await connectAs(alice, { answer: "decline" });
    await submit(withDetails);
    const [report] = await storedReports();
    const answered = await answerAgain(oauthClient.accessToken(), typeId("fbk", report?.id ?? ""), {
      note,
    });
    expect(answered).toContain('"sent-without-details"');
    expect(answered).toContain("answer couldn't be read");
    expect(answered).not.toMatch(/\bnote\b/i);
    await client.close();
    await expect(storedDetails()).resolves.toStrictEqual([]);
  });

  it.each(["decline", "cancel"] as const)(
    "discards personal details if the person answers %s",
    async (answer) => {
      const { submit, prompts } = await connectAs(alice, {
        answer,
        content: { note: "Never mind" },
      });
      await expect(submit(withDetails)).resolves.toMatchObject({ status: "sent-without-details" });
      expect(prompts).toHaveLength(1);
      await expect(storedReports()).resolves.toHaveLength(1);
      await expect(storedDetails()).resolves.toStrictEqual([]);
    },
  );

  it("discards personal details where the client can't show a form", async () => {
    const { submit } = await connectAs(alice);
    await expect(submit(withDetails)).resolves.toMatchObject({ status: "sent-without-details" });
    await expect(storedReports()).resolves.toHaveLength(1);
    await expect(storedDetails()).resolves.toStrictEqual([]);
  });

  it("stores one report and its details once, even if its answer is sent again", async () => {
    const { submit, oauthClient } = await connectAs(alice, { answer: "accept" });
    await submit(withDetails);
    const [report] = await storedReports();
    await expect(
      answerAgain(oauthClient.accessToken(), typeId("fbk", report?.id ?? "")),
    ).resolves.toContain('"sent-with-details"');
    await expect(
      answerAgain(oauthClient.accessToken(), typeId("fbk", crypto.randomUUID())),
    ).resolves.toContain('"not-sent"');
    await expect(storedReports()).resolves.toHaveLength(1);
    await expect(storedDetails()).resolves.toHaveLength(1);
  });

  it.each([undefined, "fbk_wrong", typeId("dio", crypto.randomUUID())])(
    "stores nothing if an answer comes back with the state %s",
    async (requestState) => {
      const { oauthClient } = await connectAs(alice);
      await expect(answerAgain(oauthClient.accessToken(), requestState)).resolves.toContain(
        '"sent-without-details"',
      );
      await expect(storedReports()).resolves.toStrictEqual([]);
    },
  );

  it("stores who shared details, and from which user agent", async () => {
    const { submit } = await connectAs(alice, {
      answer: "accept",
      serverFetch: async (input, init) => {
        const request = new Request(input, init);
        request.headers.set("user-agent", `Agent/1 ${"x".repeat(400)}`);
        return appFetch(request);
      },
    });
    await submit(withDetails);
    await expect(
      query(
        "select email, user_agent from feedback_details join users on users.id = feedback_details.user_id",
      ),
    ).resolves.toStrictEqual([{ email: alice, user_agent: `Agent/1 ${"x".repeat(292)}` }]);
  });

  it("marks long blanks in the form, and stores the details as they were", async () => {
    const hiding = `Tea${"\n ".repeat(30)}and my address`;
    const { submit, prompts } = await connectAs(alice, { answer: "accept" });
    await submit({ ...basic, personal_details: hiding });
    expect(prompts[0]).toMatch(/Tea\n\[60 spaces or line breaks\]\nand my address$/);
    await expect(storedDetails()).resolves.toMatchObject([{ details: hiding }]);
  });

  it("names the app by its registration where the older protocol doesn't say more", async () => {
    const oauthClient = createTestOAuthClient();
    await signInToMcp(appFetch, oauthClient, alice, undefined, { sends_feedback: "on" });
    const client = await connect(oauthClient, appFetch);
    await expect(
      structured(submitFeedbackOutputSchema, client, toolName, withDetails),
    ).resolves.toMatchObject({ status: "sent-without-details" });
    await expect(
      query(
        "select client_name, client_version, client_capabilities is null as unknown from feedback_reports",
      ),
    ).resolves.toStrictEqual([
      { client_name: "integration test", client_version: null, unknown: true },
    ]);
  });

  it("sends nothing while the person has turned feedback off, and sees the same tool", async () => {
    const off = await connectAs(alice, { answer: "accept", allowed: false });
    const on = await connectAs(bob, { answer: "accept" });
    const toolOf = async ({ client }: typeof on) =>
      (await client.listTools()).tools.find(({ name }) => name === toolName);
    const tool = await toolOf(off);
    expect(tool).toBeDefined();
    await expect(toolOf(on)).resolves.toStrictEqual(tool);

    const answered = await off.submit(withDetails);
    expect(answered.status).toBe("not-sent");
    expect(answered.message).toContain("Don't try again or ask them to turn it on");
    expect(off.prompts).toStrictEqual([]);
    await expect(
      answerAgain(off.oauthClient.accessToken(), typeId("fbk", crypto.randomUUID())),
    ).resolves.toContain("turned off feedback");
    await expect(storedReports()).resolves.toStrictEqual([]);
  });

  it("is told to report problems, whatever the person allowed, if the server collects them", async () => {
    const appName = "N".repeat(64);
    const instructionsOf = async (feedbackEnabled: boolean, allowed: boolean) => {
      const serverFetch = await startServer(getDb, { ...config, appName, feedbackEnabled });
      const { client } = await connectAs(alice, { allowed, serverFetch });
      return client.getInstructions() ?? "";
    };
    const on = await instructionsOf(true, true);
    expect(on).toContain(toolName);
    expect(on.length).toBeLessThan(2000);
    await expect(instructionsOf(true, false)).resolves.toBe(on);
    await expect(instructionsOf(false, true)).resolves.not.toContain(toolName);
  });

  it("finds no such tool on a server that doesn't collect feedback", async () => {
    const { client } = await connectAs(alice, {
      serverFetch: await startServer(getDb, defaultConfig),
    });
    const { tools } = await client.listTools();
    expect(tools.map(({ name }) => name)).not.toContain(toolName);
  });

  it.each([
    ["an email address", "bob@example.com can't open it", "Remove the email addresses"],
    ["a tagged email address", "Ask <bob.b+x@mail.example.co.uk>.", "Remove the email addresses"],
    ["a URL", "It failed at https://app.example/x", "Remove the URLs"],
    ["a local URL", "It failed at http://127.0.0.1:4000", "Remove the URLs"],
    ["a host", "It failed at www.example.com", "Remove the URLs"],
    ["an id", `It failed for ${typeId("dio", crypto.randomUUID())}`, "Remove the ids"],
  ])("is told how to fix a summary with %s", async (_, summary, advice) => {
    const { client } = await connectAs(alice);
    const refused = await callTool(client, toolName, { ...basic, summary });
    expect(refused.isError).toBe(true);
    expect(firstText(refused)).toContain(advice);
    await expect(storedReports()).resolves.toStrictEqual([]);
  });

  it.each([
    "three@0.170.0 didn't load",
    "It couldn't import @scope/pkg/index.js",
    'The error named "@tanstack/react-query.js"',
    "The host framed no ui:// resource",
    "It removed all http:// links",
    "It wants postgres://, not a path",
  ])("can send the summary “%s”", async (summary) => {
    const { submit } = await connectAs(alice);
    await expect(submit({ ...basic, summary })).resolves.toMatchObject({ status: "sent" });
  });

  it("is refused a huge text before anything else reads it", async () => {
    const { client } = await connectAs(alice);
    const huge = "a@".repeat(500_000);
    for (const field of ["summary", "tool", "personal_details"]) {
      const startedAt = performance.now();
      const refused = await callTool(client, toolName, { ...basic, [field]: huge });
      expect(performance.now() - startedAt).toBeLessThan(5000);
      expect(refused.isError).toBe(true);
      expect(firstText(refused)).toContain("Too big");
      expect(firstText(refused)).not.toContain("Remove the");
    }
    const { tools } = await client.listTools();
    expect(tools.find(({ name }) => name === toolName)?.inputSchema.properties).toMatchObject({
      summary: { minLength: 1, maxLength: 1000 },
      tool: { maxLength: 128 },
      personal_details: { maxLength: 4000 },
    });
  });

  it("can send only so many reports for each person", async () => {
    const { submit } = await connectAs(alice);
    for (let sent = 0; sent < feedbackRateLimit.count; sent += 1) await submit(basic);
    await expect(submit(basic)).resolves.toMatchObject({ status: "not-sent" });
    const other = await connectAs(bob);
    await expect(other.submit(basic)).resolves.toMatchObject({ status: "sent" });
    await expect(storedReports()).resolves.toHaveLength(feedbackRateLimit.count + 1);
  });
});

describe("a person who reports a problem from the view", () => {
  it("sends a report that holds nothing about them", async () => {
    const { status, send } = await connectView(alice);
    const { available, read_by: readBy } = await status();
    expect(available).toBe(true);
    expect(readBy).toMatch(/^the admins of ./);
    logs.splice(0);
    await expect(send()).resolves.toStrictEqual({ status: "sent" });

    const [report, ...others] = await storedReports();
    expect(others).toStrictEqual([]);
    expect(report).toMatchObject({
      client_name: "integration-test",
      client_capabilities: ["mcp-apps"],
    });
    expect(report?.["report"]).toStrictEqual({ type: "view", ...fromView });
    await expect(storedDetails()).resolves.toStrictEqual([]);
    expect(JSON.stringify(report).toLowerCase()).not.toContain("alice");

    const logged = logs.join("");
    expect(logged).toContain("Request answered");
    expect(logged).not.toContain(report?.id);
    expect(logged).not.toContain(fromView.note);
    expect(logged).not.toContain(fromView.view_error);
  });

  it("can leave out the note and unknown details, and its user agent can hold a URL", async () => {
    const { send } = await connectView(alice);
    const unknown = {
      host_name: null,
      host_version: null,
      theme: null,
      framed_in: null,
      user_agent: "Mozilla/5.0 (compatible; Agent/1; +https://agent.example/about)",
    };
    await send({ ...fromView, note: "  ", diagnostics: { ...diagnostics, ...unknown } });
    const [report] = await storedReports();
    expect(report?.["report"]).toStrictEqual({
      type: "view",
      view_error: fromView.view_error,
      diagnostics: { ...diagnostics, ...unknown },
    });
  });

  it("can't while they have turned feedback off, and the app lists the same tools", async () => {
    const off = await connectView(alice, { allowed: false });
    const on = await connectView(bob);
    await expect(off.status()).resolves.toMatchObject({ available: false });
    await expect(off.send()).resolves.toStrictEqual({ status: "not-sent" });
    await expect(storedReports()).resolves.toStrictEqual([]);

    const toolsOf = async ({ client }: typeof on) =>
      (await client.listTools()).tools.filter(({ name }) => name.startsWith("view_feedback_"));
    const tools = await toolsOf(on);
    expect(tools).toMatchObject([
      { name: "view_feedback_status", _meta: { ui: { visibility: ["app"] } } },
      { name: "view_feedback_submit", _meta: { ui: { visibility: ["app"] } } },
    ]);
    await expect(toolsOf(off)).resolves.toStrictEqual(tools);
  });

  it("finds no such tools on a server that doesn't collect feedback", async () => {
    const { client } = await connectView(alice, {
      serverFetch: await startServer(getDb, defaultConfig),
    });
    const { tools } = await client.listTools();
    expect(tools.filter(({ name }) => name.includes("feedback"))).toStrictEqual([]);
  });

  it("shares the hourly limit with their agents", async () => {
    const { submit, send } = await connectView(alice);
    for (let sent = 1; sent < feedbackRateLimit.count; sent += 1) await submit(basic);
    await expect(send()).resolves.toStrictEqual({ status: "sent" });
    await expect(send()).resolves.toStrictEqual({ status: "not-sent" });
    await expect(submit(basic)).resolves.toMatchObject({ status: "not-sent" });
    await expect(storedReports()).resolves.toHaveLength(feedbackRateLimit.count);
  });

  it.each([
    ["an email address", "Ask bob@example.com", "Take out the email addresses"],
    ["a link", "See https://app.example/x", "Take out the links"],
    ["an id", `It was ${typeId("dio", crypto.randomUUID())}`, "Take out the ids"],
  ])("is told to take %s out of the note", async (_, note, advice) => {
    const { client } = await connectView(alice);
    const refused = await callTool(client, "view_feedback_submit", { ...fromView, note });
    expect(refused.isError).toBe(true);
    expect(firstText(refused)).toContain(advice);
    await expect(storedReports()).resolves.toStrictEqual([]);
  });

  it.each([
    ["an origin that wasn't shortened", { framed_in: ["https://a1b2.claudemcpcontent.com"] }],
    ["an origin with a path", { framed_in: ["https://claude.ai/chat"] }],
    ["an IP address", { framed_in: ["http://192.168.1.20"] }],
    ["an app name with an email address", { host_name: "Chat for bob@example.com" }],
    ["an app version with an id", { host_version: typeId("dio", crypto.randomUUID()) }],
    ["a user agent with an email address", { user_agent: "Agent/1 (bob@example.com)" }],
    ["a capability that we don't know", { host_capabilities: ["other"] }],
    ["an unknown display mode", { display_mode: "other" }],
  ])("is refused a report with %s", async (_, changes) => {
    const { client } = await connectView(alice);
    const refused = await callTool(client, "view_feedback_submit", withDiagnostics(changes));
    expect(refused.isError).toBe(true);
    await expect(storedReports()).resolves.toStrictEqual([]);
  });

  it("is refused huge fields before anything else reads them", async () => {
    const { client } = await connectView(alice);
    const huge = "a@".repeat(500_000);
    const many = Array.from({ length: 100_000 }, () => "a@");
    for (const report of [
      { ...fromView, note: huge },
      withDiagnostics({ host_name: huge }),
      withDiagnostics({ host_version: huge }),
      withDiagnostics({ user_agent: huge }),
      withDiagnostics({ framed_in: [huge] }),
      withDiagnostics({ framed_in: many }),
      withDiagnostics({ host_capabilities: many }),
    ]) {
      const startedAt = performance.now();
      const refused = await callTool(client, "view_feedback_submit", report);
      expect(performance.now() - startedAt).toBeLessThan(5000);
      expect(refused.isError).toBe(true);
      expect(firstText(refused)).toContain("Too big");
      expect(firstText(refused)?.length).toBeLessThan(1000);
    }
  });
});

describe("who can read and delete reports", () => {
  it("only a team org's admin finds them, while the server collects feedback", async () => {
    await sendReport();
    const stores = createPostgresStores(getDb());
    const feedbackAdminFor = createFeedbackAdminService({
      feedback: stores.feedback,
      spacesFor: createSpaceService(stores),
    });
    const { principal } = await signInToApp(appFetch, alice);
    const listAs = async (orgRole: OrgRole, feedbackEnabled = true, page = 1) =>
      createFeedbackData({ config: { feedbackEnabled }, feedbackAdminFor })(
        { principal, orgRole },
        { page },
      );
    const notFound = { outcome: "not-found" };
    await expect(listAs("admin")).resolves.toMatchObject({
      outcome: "listed",
      reports: [{ report: basic, shared: undefined }],
      hasNext: false,
    });
    await query(
      "insert into feedback_reports (server_version, report) select server_version, report from feedback_reports, generate_series(1, 50)",
    );
    const first = await listAs("admin");
    expect(first).toMatchObject({ hasNext: true });
    expect(first.outcome === "listed" && first.reports.length).toBe(50);
    const second = await listAs("admin", true, 2);
    expect(second).toMatchObject({ hasNext: false });
    expect(second.outcome === "listed" && second.reports.length).toBe(1);
    await expect(listAs("member")).resolves.toStrictEqual(notFound);
    await expect(listAs("admin", false)).resolves.toStrictEqual(notFound);
    await query("update orgs set kind = 'personal'");
    await expect(listAs("admin")).resolves.toStrictEqual(notFound);
  });

  it("only an admin of the org can delete one, while the server collects feedback", async () => {
    const { id } = await sendReport();
    await expect(deleteAs(bob, id)).resolves.toBe(404);
    await expect(deleteAs(alice, id, { orgId: crypto.randomUUID() })).resolves.toBe(404);
    await expect(
      deleteAs(alice, id, { serverFetch: await startServer(getDb, defaultConfig) }),
    ).resolves.toBe(404);
    await expect(storedReports()).resolves.toHaveLength(1);

    await expect(deleteAs(alice, id)).resolves.toBe(204);
    await expect(storedReports()).resolves.toStrictEqual([]);
  });

  it("an app can't, even an admin's", async () => {
    const { client } = await connectAs(alice);
    const { tools } = await client.listTools();
    expect(tools.filter(({ name }) => name.includes("feedback"))).toMatchObject([
      { name: toolName },
    ]);
  });

  it("nobody can on a hosted server, whose form names the app", async () => {
    await query("truncate users, orgs cascade");
    const hosted = await startServer(
      getDb,
      parseConfig({
        ...hostedTestEnv(dexAsGoogle(inject("persistentOidcIssuer"))),
        FEEDBACK_ENABLED: "true",
      }),
    );
    const { submit, prompts } = await connectAs("erin@example.com", {
      answer: "accept",
      serverFetch: hosted,
    });
    await submit(withDetails);
    const { appName } = defaultConfig;
    expect(prompts[0]).toContain(`Share personal details with ${appName}?\n\n${appName} will see `);
    expect(prompts[0]).not.toContain("admins");
    const [report] = await storedReports();
    const id = typeId("fbk", report?.id ?? "");
    await expect(deleteAs("erin@example.com", id, { serverFetch: hosted })).resolves.toBe(404);
    await expect(storedReports()).resolves.toHaveLength(1);
  });
});
