import { describe, expect, it } from "vitest";

import { pageTags, withPageTags } from "./inject-page-tags.ts";

const tagText = (origin: string) =>
  `<link rel="stylesheet" href="/_diorama/theme.v1.css?v=def">` +
  `<script src="/_diorama/runtime.v1.js?v=abc" data-parent-origin="${origin}"></script>`;

const stream = (...chunks: Uint8Array[]) =>
  new ReadableStream<Uint8Array>({
    start: (controller) => {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });

const inject = async (...chunks: Uint8Array[]) =>
  new Uint8Array(
    await new Response(
      withPageTags(
        stream(...chunks),
        pageTags({
          themeHref: "/_diorama/theme.v1.css?v=def",
          runtimeSrc: "/_diorama/runtime.v1.js?v=abc",
          parentOrigin: "https://app.example",
          installable: false,
        }),
      ),
    ).arrayBuffer(),
  );

const text = (value: string) => new TextEncoder().encode(value);
const tag = tagText("https://app.example");

describe("withPageTags", () => {
  it("gives the same result when a chunk boundary falls inside the doctype", async () => {
    const out = await inject(text("<!DOC"), text("TYPE ht"), text("ml><p>x</p>"));
    expect(new TextDecoder().decode(out)).toBe(`<!DOCTYPE html>${tag}<p>x</p>`);
  });
});
