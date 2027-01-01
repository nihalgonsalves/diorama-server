import { z } from "zod";

import { base32Alphabet, toBase32 } from "./crypto/base32.ts";

const kinds = {
  dio: "a diorama id",
  ver: "a version id",
  cmt: "a comment id",
  dft: "a draft id",
  usr: "a user id",
  org: "an organisation id",
  inv: "an invitation id",
  spr: "a sharing proposal id",
  spc: "a space id",
  grp: "a group id",
  fbk: "a feedback report id",
} as const;

export type IdPrefix = keyof typeof kinds;

/** https://github.com/jetify-com/typeid/tree/main/spec */
export type TypeId<Prefix extends IdPrefix = IdPrefix> = `${Prefix}_${string}`;

const suffixLength = 26;
const suffixPattern = "[0-7][0-9a-hjkmnp-tv-z]{25}";
const suffixSchema = z.string().regex(new RegExp(`^${suffixPattern}$`));

/** Without a prefix, for host names, which can't hold the underscore. */
export const idSuffix = (uuid: string) =>
  toBase32(BigInt(`0x${uuid.replaceAll("-", "")}`), suffixLength);

const decode = (suffix: string) => {
  let value = 0n;
  for (const character of suffix) value = (value << 5n) | BigInt(base32Alphabet.indexOf(character));
  const hex = value.toString(16).padStart(32, "0");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

export const uuidFromSuffix = (suffix: string) =>
  suffixSchema.safeParse(suffix).success ? decode(suffix) : undefined;

export const uuidFromTypeId = (id: TypeId) => decode(id.slice(id.indexOf("_") + 1));

export const typeId = <Prefix extends IdPrefix>(prefix: Prefix, uuid: string): TypeId<Prefix> =>
  `${prefix}_${idSuffix(uuid)}`;

const anyTypeId = new RegExp(`(?:${Object.keys(kinds).join("|")})_${suffixPattern}`, "i");

export const includesTypeId = (text: string) => anyTypeId.test(text);

const kindOf = (input: unknown) =>
  typeof input === "string"
    ? Object.entries(kinds).find(([prefix]) => input.startsWith(`${prefix}_`))?.[1]
    : undefined;

export const typeIdSchema = <Prefix extends IdPrefix>(prefix: Prefix) =>
  z.templateLiteral([`${prefix}_`, suffixSchema], {
    error: ({ input }) => {
      const given = kindOf(input);
      const expected = `Expected ${kinds[prefix]}, which starts with ${prefix}_`;
      return given === undefined || given === kinds[prefix]
        ? expected
        : `${expected}, not ${given}`;
    },
  });

export const uuidFromTypeIdSchema = <Prefix extends IdPrefix>(prefix: Prefix) =>
  typeIdSchema(prefix).transform(uuidFromTypeId);
