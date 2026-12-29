import { expect, it } from "vitest";

import { idTokenClaimsSchema, identityFrom } from "./id-token.ts";

const google = "https://accounts.google.com";
const other = "https://idp.example";

it.each([
  [{ iss: other, email_verified: true }, true],
  [{ iss: other, email_verified: "true" }, true],
  [{ iss: other, email_verified: false }, false],
  [{ iss: other, email_verified: null }, false],
  [{ iss: other }, false],
  [{ iss: google, email_verified: true, hd: "acme.example" }, true],
  [{ iss: google, email_verified: true }, false],
])("the email of an account with %o is verified: %s", (claims, verified) => {
  const identity = identityFrom(
    idTokenClaimsSchema.parse({ sub: "alice", email: "alice@acme.example", ...claims }),
  );
  expect(identity.emailVerified).toBe(verified);
});
