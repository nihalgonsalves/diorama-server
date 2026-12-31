import { z } from "zod";

import { httpUrlSchema } from "../urls.ts";

export const userIdentitySchema = z.object({
  issuer: httpUrlSchema(),
  subject: z.string().min(1),
  email: z.email().optional(),
  emailVerified: z.boolean(),
  name: z.string().optional(),
  groups: z.array(z.string()),
});

export type UserIdentity = z.infer<typeof userIdentitySchema>;

export type ProviderAccount = Pick<UserIdentity, "issuer" | "subject">;

export const isSameAccount = (one: ProviderAccount, other: ProviderAccount) =>
  one.issuer === other.issuer && one.subject === other.subject;

export type Principal = { id: string; orgId: string };

export const orgMemberSchema = userIdentitySchema
  .omit({ emailVerified: true })
  .extend({ id: z.uuid(), orgId: z.uuid(), orgSlug: z.string() });

export type OrgMember = z.infer<typeof orgMemberSchema>;

export const orgRoles = ["member", "admin"] as const;

export type OrgRole = (typeof orgRoles)[number];

export const groupSources = ["provider"] as const;

export type OrgUser = { userId: string; orgId: string };

export const orgUserOf = ({ id, orgId }: Principal): OrgUser => ({ userId: id, orgId });

export type SignIn = OrgUser &
  ProviderAccount & {
    /** When the app received the provider's callback, by the store's clock. */
    signedInAt: Temporal.Instant;
  };

export type SignedInMember = { principal: OrgMember; signedInAt: Temporal.Instant };

export const signInOf = ({ principal, signedInAt }: SignedInMember): SignIn => ({
  ...orgUserOf(principal),
  issuer: principal.issuer,
  subject: principal.subject,
  signedInAt,
});
