import { randomUUIDv7 } from "node:crypto";

import type {
  GrantLimits,
  IssuedTokenHashes,
  OAuthStore,
  UserAuthorization,
} from "@diorama-server/core/auth/oauth-store";
import type { SignIn } from "@diorama-server/core/auth/principal";
import {
  and,
  count,
  desc,
  eq,
  exists,
  gt,
  inArray,
  max,
  min,
  notInArray,
  sql,
  type SQL,
} from "drizzle-orm";

import { hasAccessSince, ofAccount } from "./accounts.ts";
import { recordAccountChange, recordChange } from "./changes.ts";
import {
  after,
  ago,
  expiresIn,
  expiresWithinGrant,
  instantOf,
  isExpired,
  isLive,
} from "./columns.ts";
import { commitIf, type Database, retryWhileStale } from "./database.ts";
import { existsIn, isAnyTrue, isTrue, now } from "./expressions.ts";
import { orgMemberOf } from "./org-members.ts";
import {
  accessTokens,
  accounts,
  authorizationCodes,
  browserSessions,
  grants,
  pendingConsents,
} from "./schema.ts";

/** SQLite allows an offset only after a limit. */
const noLimit = -1;

const authorizationColumns = (
  { request, ...signIn }: UserAuthorization,
  ttl: Temporal.Duration,
) => ({
  ...signIn,
  clientId: request.clientId,
  redirectUri: request.redirectUri,
  codeChallenge: request.codeChallenge,
  state: request.state ?? null,
  resource: request.resource,
  expiresAt: expiresIn(ttl),
});

const authorizationFromRow = (
  row: typeof pendingConsents.$inferSelect | typeof authorizationCodes.$inferSelect,
): UserAuthorization => ({
  userId: row.userId,
  orgId: row.orgId,
  issuer: row.issuer,
  subject: row.subject,
  signedInAt: row.signedInAt,
  request: {
    clientId: row.clientId,
    redirectUri: row.redirectUri,
    codeChallenge: row.codeChallenge,
    state: row.state ?? undefined,
    resource: row.resource,
  },
});

const issueAccessToken = (db: Database, grantId: string, tokens: IssuedTokenHashes) =>
  db
    .insert(accessTokens)
    .values({
      tokenHash: tokens.accessTokenHash,
      grantId,
      expiresAt: expiresWithinGrant(grantId, tokens.accessTokenTtl),
    })
    .returning({ expiresAt: accessTokens.expiresAt });

const issuedAt = ([issued]: { expiresAt: Temporal.Instant }[]) => {
  if (!issued) throw new Error("Issuing an access token returned no row");
  return issued.expiresAt;
};

type GrantSignIn = Pick<SignIn, "issuer" | "subject" | "signedInAt"> | typeof grants;

const afterSignIn = (
  { signedInAt }: Pick<GrantSignIn, "signedInAt">,
  duration: Temporal.Duration,
) => after(instantOf(signedInAt, grants.signedInAt), duration);

const grantExpiry = (
  signIn: GrantSignIn,
  { lifetime, startsAgainAt, fromSignIn }: GrantLimits,
): SQL<Temporal.Instant> => {
  const startedAt =
    startsAgainAt === "each-use"
      ? now
      : sql`(select ${accounts.providerConfirmedAt} from ${accounts} where ${ofAccount(accounts, signIn)})`;
  const expiry = after(startedAt, lifetime);
  return fromSignIn ? sql`min(${expiry}, ${afterSignIn(signIn, fromSignIn)})` : expiry;
};

export const createSqliteOAuthStore = (db: Database): OAuthStore => ({
  savePendingConsent: async ({ idHash, sessionIdHash }, authorization, { ttl, maxPerUser }) => {
    const hasLiveSession = existsIn(
      browserSessions,
      and(eq(browserSessions.idHash, sessionIdHash), isLive(browserSessions.expiresAt)),
    );
    const hasAccess = hasAccessSince(authorization);
    const evicted = db
      .select({ idHash: pendingConsents.idHash })
      .from(pendingConsents)
      .where(eq(pendingConsents.userId, authorization.userId))
      .orderBy(desc(pendingConsents.expiresAt), desc(eq(pendingConsents.idHash, idHash)))
      .limit(noLimit)
      .offset(maxPerUser);
    const saved = await commitIf(
      db,
      and(hasAccess, hasLiveSession),
      db
        .insert(pendingConsents)
        .values({ idHash, sessionIdHash, ...authorizationColumns(authorization, ttl) }),
      db.delete(pendingConsents).where(inArray(pendingConsents.idHash, evicted)),
    );
    if (saved.type === "committed") return "saved";
    const [account] = await db
      .select({ userId: accounts.userId })
      .from(accounts)
      .where(and(ofAccount(accounts, authorization), hasAccess));
    return account ? "session-ended" : "access-ended-since-sign-in";
  },
  takePendingConsent: async (idHash) => {
    const [row] = await db
      .delete(pendingConsents)
      .where(and(eq(pendingConsents.idHash, idHash), isLive(pendingConsents.expiresAt)))
      .returning();
    return row && authorizationFromRow(row);
  },

  saveAuthorizationCode: async (codeHash, authorization, ttl) => {
    const saved = await commitIf(
      db,
      hasAccessSince(authorization),
      db.insert(authorizationCodes).values({
        codeHash,
        ...authorizationColumns(authorization, ttl),
        sharesFromChat: authorization.sharesFromChat,
        sendsFeedback: authorization.sendsFeedback,
      }),
    );
    return saved.type === "committed" ? "saved" : "access-ended-since-sign-in";
  },
  takeAuthorizationCode: async (codeHash) => {
    const [row] = await db
      .delete(authorizationCodes)
      .where(and(eq(authorizationCodes.codeHash, codeHash), isLive(authorizationCodes.expiresAt)))
      .returning();
    return (
      row && {
        ...authorizationFromRow(row),
        sharesFromChat: row.sharesFromChat,
        sendsFeedback: row.sendsFeedback,
      }
    );
  },

  createGrant: async ({ limits, maxGrantsPerUser, ...grant }, tokens) => {
    const id = randomUUIDv7();
    const evicted = db
      .select({ id: grants.id })
      .from(grants)
      .where(eq(grants.userId, grant.userId))
      .orderBy(desc(grants.createdAt), desc(eq(grants.id, id)))
      .limit(noLimit)
      .offset(maxGrantsPerUser);
    const created = await commitIf(
      db,
      hasAccessSince(grant),
      db.insert(grants).values({
        ...grant,
        id,
        refreshTokenHash: tokens.refreshTokenHash,
        expiresAt: grantExpiry(grant, limits),
      }),
      issueAccessToken(db, id, tokens),
      db.delete(grants).where(inArray(grants.id, evicted)),
      recordChange(db, { subjectId: grant.userId, topic: "account", change: {} }),
    );
    return created.type === "committed"
      ? { type: "created", accessTokenExpiresAt: issuedAt(created.results[1]) }
      : { type: "access-ended-since-sign-in" };
  },

  findAccountOfRefreshToken: async ({ clientId, refreshTokenHash }) => {
    const [account] = await db
      .select({ issuer: grants.issuer, subject: grants.subject })
      .from(grants)
      .where(
        and(
          eq(grants.refreshTokenHash, refreshTokenHash),
          eq(grants.clientId, clientId),
          isLive(grants.expiresAt),
        ),
      );
    return account ? { type: "current", account } : { type: "not-current" };
  },

  rotateRefreshToken: async (
    { clientId, connectionHash, refreshTokenHash },
    next,
    replayWindow,
    limits,
  ) =>
    retryWhileStale(async () => {
      const isCurrent = and(
        eq(grants.refreshTokenHash, refreshTokenHash),
        eq(grants.clientId, clientId),
        isLive(grants.expiresAt),
        limits.fromSignIn && gt(afterSignIn(grants, limits.fromSignIn), now),
      );
      const current = db.select({ id: grants.id }).from(grants).where(isCurrent);
      const [grant] = await current;
      if (grant) {
        // Keeps the previous access token, so another session still using it isn't signed out.
        const previous = db
          .select({ tokenHash: accessTokens.tokenHash })
          .from(accessTokens)
          .where(eq(accessTokens.grantId, grant.id))
          .orderBy(desc(accessTokens.issuedAt), desc(sql`rowid`))
          .limit(1);
        const rotated = await commitIf(
          db,
          exists(current),
          db
            .update(grants)
            .set({
              refreshTokenHash: next.refreshTokenHash,
              previousRefreshTokenHash: refreshTokenHash,
              rotatedAt: now,
              expiresAt: grantExpiry(grants, limits),
            })
            .where(eq(grants.id, grant.id)),
          db
            .delete(accessTokens)
            .where(
              and(eq(accessTokens.grantId, grant.id), notInArray(accessTokens.tokenHash, previous)),
            ),
          issueAccessToken(db, grant.id, next),
        );
        return rotated.type === "committed"
          ? { type: "issued", accessTokenExpiresAt: issuedAt(rotated.results[2]) }
          : "stale";
      }

      const [reused] = await db
        .select({
          id: grants.id,
          previousRefreshTokenHash: grants.previousRefreshTokenHash,
          refreshTokenHash: grants.refreshTokenHash,
          inReplayWindow: isTrue(gt(grants.rotatedAt, ago(replayWindow))),
          accessTokenExpiresAt: accessTokens.expiresAt,
        })
        .from(grants)
        .leftJoin(
          accessTokens,
          and(
            eq(accessTokens.grantId, grants.id),
            eq(accessTokens.tokenHash, next.accessTokenHash),
            isLive(accessTokens.expiresAt),
          ),
        )
        .where(
          and(
            eq(grants.connectionHash, connectionHash),
            eq(grants.clientId, clientId),
            isLive(grants.expiresAt),
          ),
        )
        .limit(1);
      if (!reused) return { type: "refused" };
      if (reused.previousRefreshTokenHash === refreshTokenHash && reused.inReplayWindow) {
        // A mismatch means `next` was derived with a server secret that has changed since.
        return reused.refreshTokenHash === next.refreshTokenHash && reused.accessTokenExpiresAt
          ? { type: "issued", accessTokenExpiresAt: reused.accessTokenExpiresAt }
          : { type: "refused" };
      }
      const isReused = eq(grants.id, reused.id);
      await db.batch([
        recordAccountChange(db, grants, isReused),
        db.delete(grants).where(isReused),
      ]);
      return { type: "refused" };
    }),

  revokeGrant: async (clientId, of) => {
    const isOfConnection =
      "connectionHash" in of
        ? eq(grants.connectionHash, of.connectionHash)
        : inArray(
            grants.id,
            db
              .select({ id: accessTokens.grantId })
              .from(accessTokens)
              .where(
                and(eq(accessTokens.tokenHash, of.accessTokenHash), isLive(accessTokens.expiresAt)),
              ),
          );
    const isRevoked = and(eq(grants.clientId, clientId), isOfConnection);
    await db.batch([
      recordAccountChange(db, grants, isRevoked),
      db.delete(grants).where(isRevoked),
    ]);
  },

  connectedClients: async (userId) => {
    const lastRefreshedAt =
      sql`${max(sql`coalesce(${grants.rotatedAt}, ${grants.createdAt})`)}`.mapWith(
        grants.createdAt,
      );
    return db
      .select({
        clientId: grants.clientId,
        grants: count(),
        firstConnectedAt: sql`${min(grants.createdAt)}`.mapWith(grants.createdAt),
        lastRefreshedAt,
        sharesFromChat: isAnyTrue(grants.sharesFromChat),
        sendsFeedback: isAnyTrue(grants.sendsFeedback),
      })
      .from(grants)
      .where(and(eq(grants.userId, userId), isLive(grants.expiresAt)))
      .groupBy(grants.clientId)
      .orderBy(desc(lastRefreshedAt), grants.clientId);
  },

  changeClientPermissions: async (userId, clientId, permissions) => {
    const isOfClient = (table: typeof authorizationCodes | typeof grants) =>
      and(eq(table.userId, userId), eq(table.clientId, clientId));
    await db.batch([
      db.update(authorizationCodes).set(permissions).where(isOfClient(authorizationCodes)),
      recordAccountChange(db, grants, isOfClient(grants)),
      db.update(grants).set(permissions).where(isOfClient(grants)),
    ]);
  },

  disconnectClients: async (userId, which) => {
    const isDisconnected = (table: typeof authorizationCodes | typeof grants) =>
      and(
        eq(table.userId, userId),
        which === "all" ? undefined : eq(table.clientId, which.clientId),
      );
    await db.batch([
      db.delete(authorizationCodes).where(isDisconnected(authorizationCodes)),
      recordAccountChange(db, grants, isDisconnected(grants)),
      db.delete(grants).where(isDisconnected(grants)),
    ]);
  },

  getAccessToken: async (tokenHash) => {
    const [row] = await db
      .select({
        expiresAt: accessTokens.expiresAt,
        grantId: grants.id,
        clientId: grants.clientId,
        resource: grants.resource,
        sharesFromChat: grants.sharesFromChat,
        sendsFeedback: grants.sendsFeedback,
        member: orgMemberOf(grants),
      })
      .from(accessTokens)
      .innerJoin(grants, eq(grants.id, accessTokens.grantId))
      .where(and(eq(accessTokens.tokenHash, tokenHash), isLive(accessTokens.expiresAt)))
      .limit(1);
    if (!row?.member) return undefined;
    const { member, ...token } = row;
    return { ...token, principal: member.principal };
  },

  getGrantMember: async (grantId) => {
    const [row] = await db
      .select({ member: orgMemberOf(grants) })
      .from(grants)
      .where(and(eq(grants.id, grantId), isLive(grants.expiresAt)));
    return row?.member ? { type: "live", principal: row.member.principal } : { type: "ended" };
  },

  deleteExpired: async () => {
    await db.batch([
      db.delete(accessTokens).where(isExpired(accessTokens.expiresAt)),
      db.delete(grants).where(isExpired(grants.expiresAt)),
      db.delete(authorizationCodes).where(isExpired(authorizationCodes.expiresAt)),
      db.delete(pendingConsents).where(isExpired(pendingConsents.expiresAt)),
    ]);
  },
});
