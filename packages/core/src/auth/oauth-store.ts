import type { OrgMember, ProviderAccount, SignIn } from "./principal.ts";

export type AuthorizationRequest = {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  state?: string | undefined;
  resource: string;
};

export type UserAuthorization = SignIn & { request: AuthorizationRequest };

export type GrantPermissions = { sharesFromChat: boolean; sendsFeedback: boolean };

export type ApprovedAuthorization = UserAuthorization & GrantPermissions;

export type AccessTokenGrant = {
  grantId: string;
  clientId: string;
  resource: string;
  sharesFromChat: boolean;
  sendsFeedback: boolean;
  principal: OrgMember;
  expiresAt: Temporal.Instant;
};

export type IssuedTokenHashes = {
  accessTokenHash: string;
  accessTokenTtl: Temporal.Duration;
  refreshTokenHash: string;
};

export type ConnectedClient = GrantPermissions & {
  clientId: string;
  grants: number;
  firstConnectedAt: Temporal.Instant;
  lastRefreshedAt: Temporal.Instant;
};

export type GrantLimits = {
  lifetime: Temporal.Duration;
  startsAgainAt: "each-use" | "provider-confirmation";
  fromSignIn?: Temporal.Duration | undefined;
};

/** `take*` methods are single-use and return `undefined` for expired entries. */
export type OAuthStore = {
  savePendingConsent: (
    consent: { idHash: string; sessionIdHash: string },
    authorization: UserAuthorization,
    limits: { ttl: Temporal.Duration; maxPerUser: number },
  ) => Promise<"saved" | "access-ended-since-sign-in" | "session-ended">;
  takePendingConsent: (idHash: string) => Promise<UserAuthorization | undefined>;

  saveAuthorizationCode: (
    codeHash: string,
    authorization: ApprovedAuthorization,
    ttl: Temporal.Duration,
  ) => Promise<"saved" | "access-ended-since-sign-in">;
  takeAuthorizationCode: (codeHash: string) => Promise<ApprovedAuthorization | undefined>;

  /**
   * Evicts the user's oldest grants beyond `maxGrantsPerUser`.
   */
  createGrant: (
    grant: SignIn &
      GrantPermissions & {
        clientId: string;
        resource: string;
        connectionHash: string;
        limits: GrantLimits;
        maxGrantsPerUser: number;
      },
    tokens: IssuedTokenHashes,
  ) => Promise<
    | { type: "created"; accessTokenExpiresAt: Temporal.Instant }
    | { type: "access-ended-since-sign-in" }
  >;
  findAccountOfRefreshToken: (current: {
    clientId: string;
    refreshTokenHash: string;
  }) => Promise<{ type: "current"; account: ProviderAccount } | { type: "not-current" }>;
  /**
   * Replaces the grant's refresh token with `next`, which must be derived from the current one.
   * The replaced token gives `next` again within `replayWindow` while `next` is current.
   * Any other token of the grant's connection revokes the grant.
   */
  rotateRefreshToken: (
    presented: { clientId: string; connectionHash: string; refreshTokenHash: string },
    next: IssuedTokenHashes,
    replayWindow: Temporal.Duration,
    limits: GrantLimits,
  ) => Promise<{ type: "issued"; accessTokenExpiresAt: Temporal.Instant } | { type: "refused" }>;
  revokeGrant: (
    clientId: string,
    of: { connectionHash: string } | { accessTokenHash: string },
  ) => Promise<void>;
  connectedClients: (userId: string) => Promise<ConnectedClient[]>;
  /** Changes every grant of the client, and the codes it hasn't exchanged yet. */
  changeClientPermissions: (
    userId: string,
    clientId: string,
    permissions: Partial<GrantPermissions>,
  ) => Promise<void>;
  disconnectClients: (userId: string, which: { clientId: string } | "all") => Promise<void>;
  getAccessToken: (tokenHash: string) => Promise<AccessTokenGrant | undefined>;
  /** For work that outlives a request, whose access token may have expired since. */
  getGrantMember: (
    grantId: string,
  ) => Promise<{ type: "live"; principal: OrgMember } | { type: "ended" }>;

  deleteExpired: () => Promise<void>;
};
