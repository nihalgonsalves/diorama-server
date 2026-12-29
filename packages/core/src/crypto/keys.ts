import { z } from "zod";

import { toBase64Url, utf8 } from "./encoding.ts";

export type ServerSecrets = readonly [string, ...string[]];

/** Newest first, for rotation. */
export const secretListSchema = (name: string) => {
  const secret = z.string().min(32, `Each ${name} must be at least 32 characters`);
  return z
    .string()
    .transform((value) => value.split(","))
    .pipe(z.tuple([secret], secret));
};

type PurposeKey = { kid: string; key: Uint8Array<ArrayBuffer> };

/** HKDF gives each purpose its own key for each secret. The `kid` lets a token name the key that it used. */
const deriveKey = async (secret: string, purpose: string): Promise<PurposeKey> => {
  const secretKey = await crypto.subtle.importKey("raw", utf8.encode(secret), "HKDF", false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle.deriveBits(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new Uint8Array(),
      info: utf8.encode(`dioramas ${purpose}`),
    },
    secretKey,
    256,
  );
  const key = new Uint8Array(bits);
  const kid = toBase64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", key))).slice(0, 8);
  return { kid, key };
};

export const createKeyRing = ([newest, ...older]: ServerSecrets, purpose: string) => {
  const current = deriveKey(newest, purpose);
  const all = Promise.all([current, ...older.map(async (secret) => deriveKey(secret, purpose))]);

  return {
    current: async () => current,
    byKid: async (kid: string | undefined) => {
      const key = (await all).find((candidate) => candidate.kid === kid);
      if (!key) throw new Error("Unknown key id");
      return key.key;
    },
  };
};

/** HMAC under the newest secret: the same input always gives the same output. */
export const createKeyedHash = (secrets: ServerSecrets, purpose: string) => {
  const hmacKey = createKeyRing(secrets, purpose)
    .current()
    .then(async ({ key }) =>
      crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]),
    );
  return async (input: string) =>
    new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey, utf8.encode(input)));
};
