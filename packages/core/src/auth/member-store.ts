import type {
  OrgRole,
  ProviderAccount,
  SignedInMember,
  SignIn,
  UserIdentity,
} from "./principal.ts";

export type AdmittedMember = { orgId: string; identity: UserIdentity; orgRole: OrgRole };

export type MemberStore = {
  storeTimeNow: () => Promise<Temporal.Instant>;
  /** Creates the person and their membership if needed. The role and groups replace earlier ones. */
  recordSignIn: (
    signIn: AdmittedMember & Pick<SignIn, "signedInAt"> & { sealedRefreshToken?: string },
  ) => Promise<SignedInMember>;
  endAccessFromEarlierSignIns: (account: ProviderAccount) => Promise<void>;
};
