import { z } from "zod";

import { toBase64Url, utf8 } from "../../crypto/encoding.ts";
import { jsonCodec } from "../../json-codec.ts";
import { listScopes } from "../diorama-store.ts";

const cursorJson = jsonCodec(
  z.object({
    updatedAt: z.codec(z.iso.datetime(), z.instanceof(Temporal.Instant), {
      decode: (value) => Temporal.Instant.from(value),
      encode: (instant) => instant.toString(),
    }),
    id: z.uuid(),
    terms: z.array(z.string()),
    archived: z.boolean(),
    scope: z.enum(listScopes),
  }),
);

export const encodeCursor = (cursor: z.output<typeof cursorJson>) =>
  toBase64Url(utf8.encode(cursorJson.encode(cursor)));

export const decodeCursor = (cursor: string) => {
  try {
    const json = utf8.decode(Uint8Array.fromBase64(cursor, { alphabet: "base64url" }));
    return cursorJson.safeParse(json).data;
  } catch {
    return undefined;
  }
};
