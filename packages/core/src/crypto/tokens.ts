import { base32Alphabet, toBase32 } from "./base32.ts";

const prefixes = {
  mcpAccess: "diorama_oat_",
  upload: "diorama_upl_",
  download: "diorama_dl_",
  browserLink: "diorama_bl_",
  invitation: "diorama_inv_",
} as const;

export type TokenKind = keyof typeof prefixes;

const secretBytes = 32;
const secretLength = 52;
const secretPattern = new RegExp(`^[${base32Alphabet}]{${secretLength}}$`);

const encode = (bytes: Uint8Array, length: number) =>
  toBase32(BigInt(`0x${bytes.toHex()}`), length);

export const tokenFrom = (kind: TokenKind, secret: Uint8Array) =>
  `${prefixes[kind]}${encode(secret, secretLength)}`;

export const generateToken = (kind: TokenKind) =>
  tokenFrom(kind, crypto.getRandomValues(new Uint8Array(secretBytes)));

export const isToken = (kind: TokenKind, value: string) =>
  value.startsWith(prefixes[kind]) && secretPattern.test(value.slice(prefixes[kind].length));

const refreshPrefix = "diorama_ort_";
const connectionBytes = 16;
const connectionLength = 26;
const refreshPattern = new RegExp(
  `^${refreshPrefix}(?<connection>[${base32Alphabet}]{${connectionLength}})_[${base32Alphabet}]{${secretLength}}$`,
);

export const generateConnection = () =>
  encode(crypto.getRandomValues(new Uint8Array(connectionBytes)), connectionLength);

/** All refresh tokens of a grant share a connection, so even one replaced long ago can revoke the grant. */
export const refreshTokenFrom = (connection: string, secret: Uint8Array) =>
  `${refreshPrefix}${connection}_${encode(secret, secretLength)}`;

export const generateRefreshToken = (connection: string) =>
  refreshTokenFrom(connection, crypto.getRandomValues(new Uint8Array(secretBytes)));

export const readRefreshToken = (
  token: string,
): { type: "refresh-token"; connection: string } | { type: "not-a-refresh-token" } => {
  const connection = refreshPattern.exec(token)?.groups?.["connection"];
  return connection === undefined
    ? { type: "not-a-refresh-token" }
    : { type: "refresh-token", connection };
};
