import { onOneLine } from "@diorama-server/core/auth/display-names";
import type { UserIdentity } from "@diorama-server/core/auth/principal";
import { httpUrlSchema } from "@diorama-server/core/urls";
import { z } from "zod";

/** Some providers send a single value as a string. */
export const claimValuesSchema = z
  .union([z.string().transform((value) => [value]), z.array(z.string())])
  .optional()
  .catch(undefined);

export const idTokenClaimsSchema = z.looseObject({
  iss: httpUrlSchema(),
  sub: z.string().min(1),
  email: z.email().optional(),
  email_verified: z.union([z.boolean(), z.stringbool()]).optional().catch(undefined),
  hd: z.string().optional(),
  name: z.string().optional(),
  groups: claimValuesSchema,
});

type IdTokenClaims = z.infer<typeof idTokenClaimsSchema>;

export const googleIssuer = "https://accounts.google.com";

/**
 * Google also verifies company addresses of personal accounts, which people keep after they leave
 * the company. Only accounts that a company manages have `hd`.
 */
const isEmailVerified = ({ iss, email_verified, hd }: IdTokenClaims) =>
  email_verified === true && (iss !== googleIssuer || hd !== undefined);

export const identityFrom = (claims: IdTokenClaims): UserIdentity => ({
  issuer: claims.iss,
  subject: claims.sub,
  email: claims.email,
  emailVerified: isEmailVerified(claims),
  name: claims.name,
  groups: (claims.groups ?? []).filter((name) => onOneLine(name) !== ""),
});
