import { Header, type HeaderData, Pax } from "tar/core";
import { describe, expect, it } from "vitest";

import { versionArchive } from "../content/version-archive.ts";
import { utf8 } from "../crypto/encoding.ts";

import { dioramaLimits } from "./diorama-limits.ts";
import { readWholeArchive } from "./draft-archive.ts";

const mtime = new Date(0);

const headerBlock = (data: HeaderData) => {
  const header = new Header({ mode: 0o644, uid: 0, gid: 0, mtime, ...data });
  header.encode();
  if (!header.block) throw new Error("No header block");
  return header.block;
};

const padded = (content: Uint8Array) => {
  const out = new Uint8Array(Math.ceil(content.byteLength / 512) * 512);
  out.set(content);
  return out;
};

const fileEntry = (path: string, content: string | Uint8Array, extra: HeaderData = {}) => {
  const bytes = typeof content === "string" ? utf8.encode(content) : content;
  return [headerBlock({ path, type: "File", size: bytes.byteLength, ...extra }), padded(bytes)];
};

const tar = (...entries: Uint8Array[][]) => {
  const blocks = [...entries.flat(), new Uint8Array(1024)];
  const out = new Uint8Array(blocks.reduce((sum, block) => sum + block.byteLength, 0));
  let offset = 0;
  for (const block of blocks) {
    out.set(block, offset);
    offset += block.byteLength;
  }
  return out;
};

/** Reads the archive in odd-sized chunks. Headers and bodies then span chunks, as they do over the network. */
const read = async (archive: Uint8Array<ArrayBuffer>, chunkSize = 509) =>
  readWholeArchive(
    ReadableStream.from(
      Array.from({ length: Math.ceil(archive.byteLength / chunkSize) }, (_, index) =>
        archive.subarray(index * chunkSize, (index + 1) * chunkSize),
      ),
    ),
  );

const refusal = async (archive: Uint8Array<ArrayBuffer>) => {
  const result = await read(archive);
  return result.outcome === "invalid" ? result.message : result.outcome;
};

describe("draft archives", () => {
  it("reads regular files, without directories, ./ or macOS metadata", async () => {
    const result = await read(
      tar(
        [headerBlock({ path: "./", type: "Directory", size: 0 })],
        fileEntry("./index.html", "<p>hi</p>"),
        [headerBlock({ path: "./css/", type: "Directory", size: 0 })],
        fileEntry("./css/site.css", "p{}"),
        fileEntry("./._index.html", "resource fork"),
        fileEntry("./css/.DS_Store", "finder"),
        fileEntry("empty.txt", ""),
      ),
    );
    expect(result).toStrictEqual({
      outcome: "read",
      files: [
        { path: "index.html", content: utf8.encode("<p>hi</p>") },
        { path: "css/site.css", content: utf8.encode("p{}") },
        { path: "empty.txt", content: new Uint8Array() },
      ],
    });
  });

  it("round-trips a version's archive, long paths included", async () => {
    const longPath = `${"nested/".repeat(20)}${"a".repeat(110)}.txt`;
    const contents = new Map([
      ["index.html", utf8.encode("<p>hi</p>")],
      [longPath, utf8.encode("deep")],
      ["logo.png", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0xff])],
    ]);
    const files = [...contents].map(([path, content]) => ({
      path,
      sha256: path,
      size: content.byteLength,
      contentType: "application/octet-stream",
    }));
    const archive = versionArchive(files, Temporal.Instant.from("2026-12-16T00:00:00Z"));
    const bytes = await new Response(
      archive.stream(
        async (file) => new Response(contents.get(file.path)).body ?? new ReadableStream(),
      ),
    ).bytes();
    expect(bytes.byteLength).toBe(archive.size);
    const result = await read(new Uint8Array(bytes));
    expect(
      result.outcome === "read" && new Map(result.files.map((file) => [file.path, file.content])),
    ).toStrictEqual(contents);
  });

  it("refuses links, devices and other entries that aren't files", async () => {
    for (const data of [
      { path: "link", type: "SymbolicLink", linkpath: "/etc/passwd", size: 0 },
      { path: "hard", type: "Link", linkpath: "index.html", size: 0 },
      { path: "tty", type: "CharacterDevice", size: 0 },
      { path: "pipe", type: "FIFO", size: 0 },
    ] satisfies HeaderData[]) {
      await expect(
        refusal(tar(fileEntry("index.html", "x"), [headerBlock(data)])),
      ).resolves.toContain("archives may hold only files");
    }
  });

  it("refuses paths dioramas can't have, wherever the path comes from", async () => {
    for (const path of ["../escape.html", "/etc/passwd", "a/../../b", "_diorama/x.js", "a\\b"]) {
      await expect(refusal(tar(fileEntry(path, "x"))), path).resolves.toContain(
        "is not a valid path",
      );
    }
    const paxPath = [new Pax({ path: "../evil.html" }).encode(), ...fileEntry("ok.html", "x")];
    await expect(refusal(tar(paxPath))).resolves.toContain("../evil.html is not a valid path");
    const globalPath = [new Pax({ path: "same.html" }, true).encode()];
    await expect(
      refusal(tar(globalPath, fileEntry("a.html", "x"), fileEntry("b.html", "y"))),
    ).resolves.toContain("isn't an uncompressed tar");
    await expect(
      refusal(tar(fileEntry("a.html", "x"), fileEntry("./a.html", "y"))),
    ).resolves.toContain("appears more than once");
  });

  it("refuses sizes past the limits before reading the body", async () => {
    const declared = dioramaLimits.maxFileBytes + 1;
    const lying = [headerBlock({ path: "big.bin", type: "File", size: declared })];
    await expect(refusal(tar(lying))).resolves.toContain(
      `larger than ${dioramaLimits.maxFileBytes} bytes`,
    );

    const chunk = new Uint8Array(dioramaLimits.maxFileBytes);
    await expect(
      refusal(tar(fileEntry("a.bin", chunk), fileEntry("b.bin", chunk), fileEntry("c.bin", "x"))),
    ).resolves.toContain(`at most ${dioramaLimits.maxVersionBytes} bytes`);
  });

  it("refuses compressed, corrupt, truncated and empty archives", async () => {
    const valid = tar(fileEntry("index.html", "<p>hi</p>"));
    await expect(read(new Uint8Array([0x1f, 0x8b, 8, 0, ...valid]))).resolves.toStrictEqual({
      outcome: "compressed",
    });

    const badChecksum = valid.slice();
    badChecksum[0] = "j".charCodeAt(0);
    await expect(refusal(badChecksum)).resolves.toContain("isn't an uncompressed tar");

    await expect(refusal(valid.subarray(0, 512 + 4))).resolves.not.toBe("read");
    await expect(refusal(valid.subarray(0, 512))).resolves.not.toBe("read");
    await expect(refusal(utf8.encode("not a tar archive at all"))).resolves.not.toBe("read");
    await expect(refusal(tar())).resolves.toContain("isn't an uncompressed tar");
    await expect(refusal(new Uint8Array())).resolves.toContain("isn't an uncompressed tar");
    await expect(
      refusal(tar([headerBlock({ path: "docs/", type: "Directory", size: 0 })])),
    ).resolves.toBe("The archive holds no files.");
  });
});
