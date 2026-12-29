import { isToken, type TokenKind } from "../crypto/tokens.ts";

export const fromHttpClient = (headers: Headers) =>
  !headers.has("origin") && !headers.has("sec-fetch-site");

export const bearerToken = (kind: TokenKind, authorization: string | undefined) => {
  const token = /^Bearer +(\S+)$/i.exec(authorization ?? "")?.[1];
  return token !== undefined && isToken(kind, token) ? token : undefined;
};
