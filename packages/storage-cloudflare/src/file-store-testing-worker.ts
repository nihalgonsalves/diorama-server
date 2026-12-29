import { z } from "zod";

import { createR2FileStore, type FileBindings } from "./file-store.ts";

const callSchema = z.enum(["put", "putStream", "stream", "copy", "delete", "deleteDiorama"]);

const answer = async (request: Request, env: FileBindings) => {
  const { pathname, searchParams } = new URL(request.url);
  const [, orgId = "", dioramaId = "", sha256 = ""] = pathname.split("/");
  const number = (name: string) => Number(searchParams.get(name));
  const files = createR2FileStore(env).inOrg(orgId);
  const call = callSchema.parse(searchParams.get("call"));
  switch (call) {
    case "put":
      await files.put(dioramaId, sha256, await request.bytes());
      return new Response();
    case "putStream": {
      const body = z.instanceof(ReadableStream<Uint8Array>).parse(request.body);
      return Response.json(await files.putStream(dioramaId, sha256, body, number("size")));
    }
    case "stream": {
      const range = searchParams.has("firstByte")
        ? { firstByte: number("firstByte"), lastByte: number("lastByte") }
        : undefined;
      const stream = await files.stream(dioramaId, sha256, range);
      return stream ? new Response(stream) : new Response(undefined, { status: 404 });
    }
    case "copy":
      await files.copy(dioramaId, searchParams.get("to") ?? "", sha256);
      return new Response();
    case "delete":
      await files.delete(dioramaId, sha256);
      return new Response();
    case "deleteDiorama":
      await files.deleteDiorama(dioramaId);
      return new Response();
    default:
      return call satisfies never;
  }
};

export default {
  fetch: async (request: Request, env: FileBindings) =>
    answer(request, env).catch((error: unknown) => new Response(String(error), { status: 500 })),
};
