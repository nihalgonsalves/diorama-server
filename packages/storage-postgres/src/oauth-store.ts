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
  gt,
  inArray,
  max,
  min,
  notInArray,
  sql,
  type SQL,
} from "drizzle-orm";

import { holdAccessUntilTransactionEnds, ofAccount } from "./accounts.ts";
import { accountOf, notifyChanges } from "./change-feed.ts";
import {
  ago,
  expiresIn,
  expiresWithinGrant,
  instantOf,
  interval,
  isExpired,
  isLive,
  orgMemberColumns,
  orgMemberFromRow,
  sameMembership,
} from "./columns.ts";
import type { Database, Transaction } from "./database.ts";
import { falseIfNull, isAnyTrue, now } from "./expressions.ts";
import {
  accessTokens,
  accounts,
  authorizationCodes,
  browserSessions,
  grants,
  orgMembers,
  pendingConsents,
} from "./schema.ts";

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

const issueAccessToken = async (tx: Transaction, grantId: string, tokens: IssuedTokenHashes) => {
  const [issued] = await tx
    .insert(accessTokens)
    .values({
      tokenHash: tokens.accessTokenHash,
      grantId,
      expiresAt: expiresWithinGrant(grantId, tokens.accessTokenTtl),
    })
    .returning({ expiresAt: accessTokens.expiresAt });
  if (!issued) throw new Error("Issuing an access token returned no row");
  return issued.expiresAt;
};

type GrantSignIn = Pick<SignIn, "issuer" | "subject" | "signedInAt"> | typeof grants;

const afterSignIn = (
  { signedInAt }: Pick<GrantSignIn, "signedInAt">,
  duration: Temporal.Duration,
): SQL<Temporal.Instant> =>
  sql`${instantOf(signedInAt, grants.signedInAt)} + ${interval(duration)}`;

const grantExpiry = (
  signIn: GrantSignIn,
  { lifetime, startsAgainAt, fromSignIn }: GrantLimits,
): SQL<Temporal.Instant> => {
  const startedAt =
    startsAgainAt === "each-use"
      ? now
      : sql`(select ${accounts.providerConfirmedAt} from ${accounts} where ${ofAccount(accounts, signIn)})`;
  const expiry = sql<Temporal.Instant>`${startedAt} + ${interval(lifetime)}`;
  return fromSignIn ? sql`least(${expiry}, ${afterSignIn(signIn, fromSignIn)})` : expiry;
};

const endGrantsWhere = async (tx: Transaction, isEnding: SQL | undefined) => {
  const ended = await tx.delete(grants).where(isEnding).returning({ userId: grants.userId });
  await notifyChanges(tx, ended.map(accountOf));
};

export const createPostgresOAuthStore = (db: Database): OAuthStore => ({
  savePendingConsent: async ({ idHash, sessionIdHash }, authorization, { ttl, maxPerUser }) =>
    db.transaction(async (tx) => {
      const access = await holdAccessUntilTransactionEnds(tx, authorization);
      if (access !== "held") return access;
      const [session] = await tx
        .select({ idHash: browserSessions.idHash })
        .from(browserSessions)
        .where(and(eq(browserSessions.idHash, sessionIdHash), isLive(browserSessions.expiresAt)))
        .for("key share");
      if (!session) return "session-ended";
      await tx
        .insert(pendingConsents)
        .values({ idHash, sessionIdHash, ...authorizationColumns(authorization, ttl) });
      const evicted = tx
        .select({ idHash: pendingConsents.idHash })
        .from(pendingConsents)
        .where(eq(pendingConsents.userId, authorization.userId))
        .orderBy(desc(pendingConsents.expiresAt))
        .offset(maxPerUser);
      await tx.delete(pendingConsents).where(inArray(pendingConsents.idHash, evicted));
      return "saved";
    }),
  takePendingConsent: async (idHash) => {
    const [row] = await db
      .delete(pendingConsents)
      .where(and(eq(pendingConsents.idHash, idHash), isLive(pendingConsents.expiresAt)))
      .returning();
    return row && authorizationFromRow(row);
  },

  saveAuthorizationCode: async (codeHash, authorization, ttl) =>
    db.transaction(async (tx) => {
      const access = await holdAccessUntilTransactionEnds(tx, authorization);
      if (access !== "held") return access;
      await tx.insert(authorizationCodes).values({
        codeHash,
        ...authorizationColumns(authorization, ttl),
        sharesFromChat: authorization.sharesFromChat,
        sendsFeedback: authorization.sendsFeedback,
      });
      return "saved";
    }),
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

  createGrant: async ({ limits, maxGrantsPerUser, ...grant }, tokens) =>
    db.transaction(async (tx) => {
      const access = await holdAccessUntilTransactionEnds(tx, grant);
      if (access !== "held") return { type: access };
      const [created] = await tx
        .insert(grants)
        .values({
          ...grant,
          refreshTokenHash: tokens.refreshTokenHash,
          expiresAt: grantExpiry(grant, limits),
        })
        .returning({ id: grants.id });
      if (!created) throw new Error("Creating a grant returned no row");
      const accessTokenExpiresAt = await issueAccessToken(tx, created.id, tokens);

      const evicted = tx
        .select({ id: grants.id })
        .from(grants)
        .where(eq(grants.userId, grant.userId))
        .orderBy(desc(grants.createdAt))
        .offset(maxGrantsPerUser);
      await tx.delete(grants).where(inArray(grants.id, evicted));
      await notifyChanges(tx, [accountOf(grant)]);
      return { type: "created", accessTokenExpiresAt };
    }),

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
    db.transaction(async (tx) => {
      const [grant] = await tx
        .update(grants)
        .set({
          refreshTokenHash: next.refreshTokenHash,
          previousRefreshTokenHash: refreshTokenHash,
          rotatedAt: now,
          expiresAt: grantExpiry(grants, limits),
        })
        .where(
          and(
            eq(grants.refreshTokenHash, refreshTokenHash),
            eq(grants.clientId, clientId),
            isLive(grants.expiresAt),
            limits.fromSignIn && gt(afterSignIn(grants, limits.fromSignIn), now),
          ),
        )
        .returning({ id: grants.id });
      if (grant) {
        // Keeps the previous access token, so another session still using it isn't signed out.
        const previous = tx
          .select({ tokenHash: accessTokens.tokenHash })
          .from(accessTokens)
          .where(eq(accessTokens.grantId, grant.id))
          .orderBy(desc(accessTokens.issuedAt))
          .limit(1);
        await tx
          .delete(accessTokens)
          .where(
            and(eq(accessTokens.grantId, grant.id), notInArray(accessTokens.tokenHash, previous)),
          );
        return {
          type: "issued",
          accessTokenExpiresAt: await issueAccessToken(tx, grant.id, next),
        };
      }

      const [reused] = await tx
        .select({
          id: grants.id,
          previousRefreshTokenHash: grants.previousRefreshTokenHash,
          refreshTokenHash: grants.refreshTokenHash,
          inReplayWindow: falseIfNull(gt(grants.rotatedAt, ago(replayWindow))),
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
      await endGrantsWhere(tx, eq(grants.id, reused.id));
      return { type: "refused" };
    }),

  revokeGrant: async (clientId, of) => {
    const isRevoked =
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
    await db.transaction(async (tx) =>
      endGrantsWhere(tx, and(eq(grants.clientId, clientId), isRevoked)),
    );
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
    await db.transaction(async (tx) => {
      await tx.update(authorizationCodes).set(permissions).where(isOfClient(authorizationCodes));
      const changed = await tx
        .update(grants)
        .set(permissions)
        .where(isOfClient(grants))
        .returning({ userId: grants.userId });
      await notifyChanges(tx, changed.map(accountOf));
    });
  },

  disconnectClients: async (userId, which) => {
    const isDisconnected = (table: typeof authorizationCodes | typeof grants) =>
      and(
        eq(table.userId, userId),
        which === "all" ? undefined : eq(table.clientId, which.clientId),
      );
    await db.transaction(async (tx) => {
      await tx.delete(authorizationCodes).where(isDisconnected(authorizationCodes));
      await endGrantsWhere(tx, isDisconnected(grants));
    });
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
        principal: orgMemberColumns(grants),
      })
      .from(accessTokens)
      .innerJoin(grants, eq(grants.id, accessTokens.grantId))
      .innerJoin(orgMembers, sameMembership(orgMembers, grants))
      .where(and(eq(accessTokens.tokenHash, tokenHash), isLive(accessTokens.expiresAt)))
      .limit(1);
    return row && { ...row, principal: orgMemberFromRow(row.principal) };
  },

  getGrantMember: async (grantId) => {
    const [row] = await db
      .select({ principal: orgMemberColumns(grants) })
      .from(grants)
      .innerJoin(orgMembers, sameMembership(orgMembers, grants))
      .where(and(eq(grants.id, grantId), isLive(grants.expiresAt)));
    return row ? { type: "live", principal: orgMemberFromRow(row.principal) } : { type: "ended" };
  },

  /** One delete at a time: deleting grants cascades to access tokens, and in parallel they can deadlock. */
  deleteExpired: async () => {
    await db.delete(accessTokens).where(isExpired(accessTokens.expiresAt));
    await db.delete(grants).where(isExpired(grants.expiresAt));
    await db.delete(authorizationCodes).where(isExpired(authorizationCodes.expiresAt));
    await db.delete(pendingConsents).where(isExpired(pendingConsents.expiresAt));
  },
});
