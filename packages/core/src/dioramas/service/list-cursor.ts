import { z } from "zod";

import { toBase64Url, utf8 } from "../../crypto/encoding.ts";
import { jsonCodec } from "../../json-codec.ts";
import { lookupScopes } from "../diorama-store.ts";

const instantSchema = z.codec(z.iso.datetime(), z.instanceof(Temporal.Instant), {
  decode: (value) => Temporal.Instant.from(value),
  encode: (instant) => instant.toString(),
});

const createCursor = <T extends z.core.$ZodType>(schema: T) => {
  const json = jsonCodec(schema);
  return {
    encode: (cursor: z.output<T>) => toBase64Url(utf8.encode(z.encode(json, cursor))),
    decode: (cursor: string) => {
      try {
        const decoded = utf8.decode(Uint8Array.fromBase64(cursor, { alphabet: "base64url" }));
        return json.safeParse(decoded).data;
      } catch {
        return undefined;
      }
    },
  };
};

export const listCursor = createCursor(
  z.object({
    updatedAt: instantSchema,
    id: z.uuid(),
    terms: z.array(z.string()),
    archived: z.boolean(),
    scope: z.enum(lookupScopes).optional(),
    spaceId: z.uuid().optional(),
  }),
);

export const deletedCursor = createCursor(z.object({ deletedAt: instantSchema, id: z.uuid() }));
