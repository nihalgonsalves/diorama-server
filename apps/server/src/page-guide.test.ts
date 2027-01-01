import { readFile } from "node:fs/promises";

import { useTestDatabase } from "@diorama-server/storage-postgres/testing";
import { SkillsClient } from "@modelcontextprotocol/client/ext/skills";
import { describe, expect, it } from "vitest";

import {
  callTool,
  connect,
  createTestOAuthClient,
  signInToMcp,
  startServer,
} from "../test/testing.ts";

const getDb = useTestDatabase();

describe("page guide", () => {
  it("serves the same guide, with the runtime's types, as a tool and as a skill", async () => {
    const appFetch = await startServer(getDb);
    const oauthClient = createTestOAuthClient();
    await signInToMcp(appFetch, oauthClient, "alice@example.com");
    const client = await connect(oauthClient, appFetch);

    const result = await callTool(client, "page_guide", {});
    expect(JSON.stringify(result.content)).toContain("type DataClient");

    const skills = new SkillsClient(client);
    const [skill] = (await skills.list()).skills;
    expect(skill?.frontmatter.name).toBe("diorama-pages");
    if (!skill) return;
    const manifest = await skills.read(skill);
    expect(manifest.body).toContain("## Page data");
    const types = await skills.read(skill, "runtime.d.ts");
    expect(types.text).toContain("type DataClient");
  });
});

const expandBraces = (pattern: string): string[] => {
  const match = /\{([^}]*)\}/.exec(pattern);
  if (!match) return [pattern];
  const [group, options = ""] = match;
  return options.split(",").flatMap((option) => expandBraces(pattern.replace(group, option)));
};

describe("page guide themes", () => {
  it("lists exactly the theme's variables", async () => {
    const appFetch = await startServer(getDb);
    const oauthClient = createTestOAuthClient();
    await signInToMcp(appFetch, oauthClient, "alice@example.com");
    const client = await connect(oauthClient, appFetch);
    const { content } = await callTool(client, "page_guide", {});
    const guide = content.map((part) => (part.type === "text" ? part.text : "")).join("");

    const theme = await readFile(
      new URL(import.meta.resolve("@diorama-server/design-tokens/theme.css")),
      "utf8",
    );
    const themeNames = [...theme.matchAll(/^\s*(--[\w-]+):/gm)].map(([, name]) => name);
    const themeVariables = guide.slice(
      guide.indexOf("### Theme variables"),
      guide.indexOf("## The runtime"),
    );
    const listed = /```text\n(.*?)```/s.exec(themeVariables)?.[1] ?? "";
    const listedNames = listed.split("\n").filter(Boolean).flatMap(expandBraces);
    expect(new Set(listedNames)).toStrictEqual(new Set(themeNames));
  });
});
