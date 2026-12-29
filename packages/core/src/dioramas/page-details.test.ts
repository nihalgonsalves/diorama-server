import { describe, expect, it } from "vitest";

import { readPageMetadata, rewritePageDetails } from "./page-metadata.ts";

const details = (html: string) => readPageMetadata(html, []).metadata;

describe("readPageMetadata", () => {
  it("reads what comes before elements that are nested too deeply, and stops there", () => {
    const nested = "<b>".repeat(600);
    expect(
      details(`<title>First</title>${nested}<meta name="description" content="Late">`),
    ).toMatchObject({ title: "First", description: undefined });
  });

  it("counts only open elements, not tags", () => {
    const siblings = "<p>Text<br><img src=x><b>bold</b>".repeat(10_000);
    expect(details(`${siblings}<title>Last</title>`)).toMatchObject({ title: "Last" });
  });
});

describe("rewritePageDetails", () => {
  it("replaces the title and description in place", () => {
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Old &amp; tired</title><meta name="description" content="Old"></head><body><svg><title>Icon</title></svg></body></html>`;
    const rewritten = rewritePageDetails(html, {
      title: "New <&> title",
      description: 'Says "hi" & more',
    });
    expect(details(rewritten)).toMatchObject({
      title: "New <&> title",
      description: 'Says "hi" & more',
    });
    expect(rewritten).toContain("<svg><title>Icon</title></svg>");
    expect(rewritten.match(/<title>/g)).toHaveLength(2);
  });

  it("adds them after <head> where the page has none, and removes an emptied description", () => {
    const html = `<!doctype html><html><head><style>p{}</style></head><body><p>Hi</p></body></html>`;
    const added = rewritePageDetails(html, { title: "Added", description: "About it" });
    expect(added).toContain(
      `<head><title>Added</title><meta name="description" content="About it">`,
    );
    expect(details(added)).toMatchObject({ title: "Added", description: "About it" });
    const removed = rewritePageDetails(added, { title: "Added", description: "" });
    expect(removed).toBe(
      `<!doctype html><html><head><title>Added</title><style>p{}</style></head><body><p>Hi</p></body></html>`,
    );
  });

  it("leaves out what it isn't given", () => {
    const html = `<title>Kept</title><meta name="description" content="Old">`;
    expect(rewritePageDetails(html, { description: "New" })).toBe(
      `<title>Kept</title><meta name="description" content="New">`,
    );
    expect(rewritePageDetails(html, { title: "New" })).toBe(
      `<title>New</title><meta name="description" content="Old">`,
    );
  });

  it("replaces the image with the tags that describe it, and removes every one", () => {
    const html = `<title>T</title><meta property="og:image" content="a.svg"><meta property="og:image:width" content="9"><p>Hi</p><meta property="og:image" content="b.svg">`;
    expect(rewritePageDetails(html, { imagePath: "new.jpg" })).toBe(
      `<title>T</title><meta property="og:image" content="new.jpg"><p>Hi</p>`,
    );
    expect(rewritePageDetails(html, { imagePath: "" })).toBe(`<title>T</title><p>Hi</p>`);
  });

  it("adds an image beside details that it adds or replaces at the same place", () => {
    const all = { title: "New", description: "About", imagePath: "new.jpg" };
    const rewritten = `<title>New</title><meta name="description" content="About"><meta property="og:image" content="new.jpg">`;
    for (const html of [
      "",
      `<title>Old</title>`,
      `<title>Old</title><meta name="description" content="Old">`,
      `<title>Old</title><meta property="og:image" content="old.svg">`,
    ]) {
      expect(rewritePageDetails(html, all)).toBe(rewritten);
    }
    expect(
      rewritePageDetails(`<meta name="description" content="Old"><title>Old</title>`, all),
    ).toBe(
      `<meta name="description" content="About"><meta property="og:image" content="new.jpg"><title>New</title>`,
    );
  });

  it("removes thousands of image tags without copying the page for each", () => {
    const html = `<title>T</title>${'<meta name="og:image">'.repeat(200_000)}`;
    const startedAt = performance.now();
    expect(rewritePageDetails(html, { imagePath: "" })).toBe("<title>T</title>");
    expect(performance.now() - startedAt).toBeLessThan(2000);
  });

  it("adds them to a fragment without <head>", () => {
    const rewritten = rewritePageDetails("<!doctype html><p>Hi</p>", {
      title: "T",
      description: "",
    });
    expect(rewritten).toBe("<!doctype html><title>T</title><p>Hi</p>");
  });
});
