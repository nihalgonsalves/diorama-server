import { bearerToken, fromHttpClient } from "@diorama-server/core/auth/agent-requests";
import type { Refusal } from "@diorama-server/core/auth/authorization";
import { forbiddenMessage } from "@diorama-server/core/auth/refusal-messages";
import { dioramaLimits } from "@diorama-server/core/dioramas/diorama-limits";
import type { DraftAccess } from "@diorama-server/core/dioramas/draft-access";
import { archiveHint, maxArchiveBytes } from "@diorama-server/core/dioramas/draft-archive";
import type { TypeId } from "@diorama-server/core/type-ids";
import { type Context, Hono } from "hono";
import { defineMiddleware } from "hono/handler";
import { z } from "zod";

import type { Config } from "../config.ts";
import { fileSummary } from "../mcp/summaries.ts";
import { draftUuidSchema } from "../shared/diorama-tools.ts";

const draftPrefix = "/drafts/";
const archivePattern = `${draftPrefix}:draftId/`;
const filePattern = `${draftPrefix}:draftId/:path{.+}`;

export const contentDigestOption = (path: string) =>
  `-H "Content-Digest: sha-256=:$(openssl dgst -sha256 -binary ${path} | openssl base64 -A):"`;

export const sha256DigestCodec = z.codec(
  z.string().regex(/^sha-256=:[A-Za-z0-9+/]{43}=:$/),
  z.string().regex(/^[0-9a-f]{64}$/),
  {
    decode: (member) => Uint8Array.fromBase64(member.slice("sha-256=:".length, -1)).toHex(),
    encode: (hex) => `sha-256=:${Uint8Array.fromHex(hex).toBase64()}:`,
  },
);

const declaredSha256 = (header: string | undefined) => {
  const member = header
    ?.split(",")
    .map((part) => part.trim())
    .find((part) => part.startsWith("sha-256="));
  const parsed = sha256DigestCodec.safeParse(member);
  return parsed.success ? parsed.data : undefined;
};

export const draftUrl = (config: Config, draftId: TypeId<"dft">) =>
  new URL(`${draftPrefix}${draftId}/`, config.publicUrl);

type ResolvedDraft = NonNullable<Awaited<ReturnType<DraftAccess["resolve"]>>>;
type DraftEnv = { Variables: { draft: ResolvedDraft } };

type Refused = Refusal | { outcome: "invalid"; message: string } | { outcome: "missing-file" };

const requestBody = (request: Request) => request.body ?? ReadableStream.from([]);

/**
 * For agents' HTTP clients, authenticated by the draft's upload token alone. Browsers are refused,
 * and downloads are never rendered: their content is untrusted and this is the app's origin.
 */
export const createDraftRoutes = (draftAccess: DraftAccess) => {
  const routes = new Hono<DraftEnv>();
  const notFound =
    "No such draft, or it expired or was published, or the token is wrong or expired. Call start_draft: with draft_id for a new token, or without it for a new draft.";

  const refused = (c: Context, refusal: Refused) => {
    if (refusal.outcome === "not-found") return c.text(notFound, 404);
    if (refusal.outcome === "missing-file") {
      return c.text(`The draft has no file at ${c.req.param("path")}.`, 404);
    }
    if (refusal.outcome === "forbidden") return c.text(forbiddenMessage(refusal), 403);
    return c.text(refusal.message, 400);
  };

  const authorizeDraft = defineMiddleware<DraftEnv>(async (c, next) => {
    if (!fromHttpClient(c.req.raw.headers)) {
      return c.text("Drafts' files are for HTTP clients such as curl, not browsers.", 403);
    }
    const token = bearerToken("upload", c.req.header("authorization"));
    const draftId = draftUuidSchema.safeParse(c.req.param("draftId")).data;
    const draft =
      token === undefined || draftId === undefined
        ? undefined
        : await draftAccess.resolve(draftId, token);
    if (!draft) return c.text(notFound, 404);
    c.set("draft", draft);
    return next();
  });
  routes.use(archivePattern, authorizeDraft);
  routes.use(filePattern, authorizeDraft);

  routes.put(archivePattern, async (c) => {
    const tooLarge = `An archive may hold at most ${maxArchiveBytes} bytes. ${archiveHint}`;
    if (Number(c.req.header("content-length") ?? 0) > maxArchiveBytes) {
      return c.text(tooLarge, 413);
    }
    const stored = await c.var.draft.putArchive(requestBody(c.req.raw));
    if (stored.outcome === "compressed") {
      return c.text("Send an uncompressed tar archive: drop tar's -z.", 415);
    }
    if (stored.outcome === "too-large") return c.text(tooLarge, 413);
    if (stored.outcome === "at-capacity") {
      return c.text("Too many archives are uploading. Try again when one is done.", 429);
    }
    if (stored.outcome !== "stored") return refused(c, stored);
    return c.json({ files: stored.files.map(fileSummary) }, 201);
  });

  routes.put(filePattern, async (c) => {
    const length = c.req.header("content-length");
    if (length === undefined || !/^\d+$/.test(length) || c.req.header("transfer-encoding")) {
      return c.text("Send a Content-Length, as curl -T does.", 411);
    }
    const size = Number(length);
    if (size > dioramaLimits.maxFileBytes) {
      return c.text(`A file may hold at most ${dioramaLimits.maxFileBytes} bytes.`, 413);
    }
    const sha256 = declaredSha256(c.req.header("content-digest"));
    if (sha256 === undefined) {
      return c.text(
        `Send the file's SHA-256 in a Content-Digest header: ${contentDigestOption("FILE")}`,
        400,
      );
    }
    const stored = await c.var.draft.put({
      path: c.req.param("path"),
      sha256,
      size,
      body: requestBody(c.req.raw),
    });
    if (stored.outcome !== "stored") return refused(c, stored);
    return c.json(fileSummary(stored.file), 201);
  });

  routes.get(filePattern, async (c) => {
    if (c.req.method === "HEAD") {
      c.header("allow", "GET, PUT, DELETE");
      return c.body(null, 405);
    }
    const read = await c.var.draft.read(c.req.param("path"));
    if (read.outcome !== "read") return refused(c, read);
    return c.body(read.stream, 200, {
      "content-type": "application/octet-stream",
      "content-length": String(read.file.size),
      "content-disposition": "attachment",
      "cache-control": "no-store",
    });
  });

  routes.delete(filePattern, async (c) => {
    const removed = await c.var.draft.remove(c.req.param("path"));
    if (removed.outcome !== "changed") return refused(c, removed);
    return c.body(null, 204);
  });

  return routes;
};
