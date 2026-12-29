import { createHash, timingSafeEqual } from "node:crypto";

import { toBase64Url, utf8 } from "./encoding.ts";

export const generateSecret = () => toBase64Url(crypto.getRandomValues(new Uint8Array(32)));

export const hashSecret = (secret: string) =>
  toBase64Url(createHash("sha256").update(secret).digest());

export const secretsEqual = (expected: string, actual: string) => {
  const [a, b] = [utf8.encode(expected), utf8.encode(actual)];
  return a.length === b.length && timingSafeEqual(a, b);
};

export const verifyPkceS256 = (codeVerifier: string, codeChallenge: string) =>
  secretsEqual(hashSecret(codeVerifier), codeChallenge);
