import type {
  OrgRole,
  ProviderAccount,
  SignedInMember,
  SignIn,
  UserIdentity,
} from "./principal.ts";

export type OrgToJoin = { type: "existing"; orgId: string } | { type: "personal" };

export type AdmittedMember = { org: OrgToJoin; identity: UserIdentity; orgRole: OrgRole };

export type SignInToRecord = AdmittedMember &
  Pick<SignIn, "signedInAt"> & { sealedRefreshToken?: string };

export type RecordedSignIn = SignedInMember & { account: "new" | "existing" };

export type MemberStore = {
  storeTimeNow: () => Promise<Temporal.Instant>;
  recordSignIn: (signIn: SignInToRecord) => Promise<RecordedSignIn>;
  endAccessFromEarlierSignIns: (account: ProviderAccount) => Promise<void>;
};
