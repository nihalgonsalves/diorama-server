import { describe, expect, it } from "vitest";

import { idSuffix } from "../type-ids.ts";

import { createContentHosts } from "./content-hosts.ts";

const dioramaId = crypto.randomUUID();
const shownId = crypto.randomUUID();
const diorama = idSuffix(dioramaId);
const shown = idSuffix(shownId);

describe.each([
  ["https://content.localhost:4002", "https://embed.content.localhost:4002"],
  ["https://example-tunnel.com", "https://embed.example-tunnel.com"],
])("hosts under %s", (contentUrl, embedUrl) => {
  const hosts = createContentHosts({
    contentUrl: new URL(contentUrl),
    embedUrl: new URL(embedUrl),
  });
  const domain = new URL(contentUrl).host;

  it("each kind of host is read back as what it was made for", () => {
    const version = { dioramaId, versionId: shownId };
    const draft = { dioramaId, draftId: shownId };
    for (const [origin, host] of [
      [hosts.dioramaOrigin(dioramaId), { kind: "diorama", dioramaId }],
      [hosts.versionOrigin(version), { kind: "version", ...version }],
      [hosts.draftOrigin(draft), { kind: "draft", ...draft }],
      [hosts.embedOrigin, { kind: "embed" }],
    ] as const) {
      const url = new URL(origin);
      expect(hosts.hostFrom(url.host)).toStrictEqual(host);
      expect(hosts.hostFrom(url.host.toUpperCase())).toStrictEqual(host);
      const [label = ""] = url.hostname.split(".");
      expect(label.length).toBeLessThanOrEqual(63);
    }
  });

  it.each([
    "draft",
    `${diorama}-draft`,
    `${diorama}--draft`,
    `${diorama}-${shown}-`,
    `${diorama}-${shown}-version`,
    `${diorama}-${shown}-draft-draft`,
    `${diorama}-${shown}-${shown}`,
    `-${diorama}-${shown}-draft`,
    `draft-${diorama}-${shown}`,
    `x.${diorama}-${shown}-draft`,
  ])("%s names nothing", (label) => {
    expect(hosts.hostFrom(`${label}.${domain}`)).toBeUndefined();
  });
});
