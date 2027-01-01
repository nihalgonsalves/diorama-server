import { groupSources, orgRoles } from "@diorama-server/core/auth/principal";
import {
  type GuestRole,
  guestRoleSchema,
  type SharedRole,
  sharedRoleSchema,
} from "@diorama-server/core/auth/roles";
import { contributionKinds } from "@diorama-server/core/dioramas/diorama-store";
import { webhookErrors } from "@diorama-server/core/events/webhook-sender";
import type {
  ClientCapability,
  FeedbackReport,
} from "@diorama-server/core/feedback/feedback-store";
import type { OrgEventDetail } from "@diorama-server/core/orgs/org-events";
import { orgKinds } from "@diorama-server/core/orgs/org-store";
import { spaceAudiences } from "@diorama-server/core/orgs/spaces";
import type { EmailCounter } from "@diorama-server/core/sharing/invitation-store";
import { proposalStatuses } from "@diorama-server/core/sharing/proposal-store";
import type { DocumentData } from "@diorama-server/protocol/data";
import { and, eq, getColumns, gt, isNotNull, isNull, sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  customType,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTableCreator,
  pgView,
  primaryKey,
  text,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { now } from "./expressions.ts";

const pgTable = pgTableCreator((name) => name, "snake_case");

const timestamptz = customType<{
  data: Temporal.Instant;
  driverData: string;
  config: { precision: number };
}>({
  dataType: (config) =>
    config ? `timestamp(${config.precision}) with time zone` : "timestamp with time zone",
  toDriver: (instant) => instant.toString(),
  fromDriver: (value) => Temporal.Instant.from(value),
});

const timestamptzDefaultNow = () => timestamptz().notNull().default(now);

const millisecondsDefaultNow = () => timestamptz({ precision: 3 }).notNull().default(now);

/** Sorts by bytes, which for UTF-8 is code point order. */
const byteOrderedText = customType<{ data: string }>({ dataType: () => 'text COLLATE "C"' });

const inList = (values: readonly string[]) =>
  sql.raw(values.map((value) => `'${value}'`).join(", "));

export const orgs = pgTable(
  "orgs",
  {
    id: uuid()
      .primaryKey()
      .default(sql`uuidv7()`),
    slug: text().notNull().unique(),
    name: text().notNull(),
    kind: text({ enum: orgKinds }).notNull(),
    createdAt: timestamptzDefaultNow(),
  },
  (table) => [check("orgs_kind", sql`${table.kind} in (${inList(orgKinds)})`)],
);

export const orgPublishes = pgTable("org_publishes", {
  orgId: uuid()
    .primaryKey()
    .references(() => orgs.id, { onDelete: "cascade" }),
  windowStart: timestamptzDefaultNow(),
  count: integer().notNull(),
});

export const users = pgTable(
  "users",
  {
    id: uuid()
      .primaryKey()
      .default(sql`uuidv7()`),
    email: text(),
    emailVerified: boolean().notNull().default(false),
    name: text(),
    createdAt: timestamptzDefaultNow(),
    updatedAt: timestamptzDefaultNow(),
  },
  (table) => [index("users_lower_email_index").on(sql`lower(${table.email})`)],
);

export const accounts = pgTable(
  "accounts",
  {
    issuer: text().notNull(),
    subject: text().notNull(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamptzDefaultNow(),
    lastSignedInAt: timestamptzDefaultNow(),
    accessEndedAt: timestamptz(),
    sealedRefreshToken: text(),
    providerConfirmedAt: timestamptzDefaultNow(),
    providerInconclusiveAt: timestamptz(),
    providerCheckFailedAt: timestamptz(),
    providerCheckLeaseExpiresAt: timestamptz(),
  },
  (table) => [primaryKey({ columns: [table.issuer, table.subject] }), index().on(table.userId)],
);

export const accountDeletions = pgTable("account_deletions", {
  userId: uuid()
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  requestedAt: timestamptzDefaultNow(),
  lastRunAt: timestamptz(),
});

export const orgsToDelete = pgTable("orgs_to_delete", {
  orgId: uuid()
    .primaryKey()
    .references(() => orgs.id, { onDelete: "cascade" }),
});

export const memberships = pgTable(
  "memberships",
  {
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    orgId: uuid()
      .notNull()
      .references(() => orgs.id),
    role: text({ enum: orgRoles }).notNull(),
    createdAt: timestamptzDefaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.orgId] }),
    index().on(table.orgId),
    check("memberships_role", sql`${table.role} in (${inList(orgRoles)})`),
  ],
);

const membershipColumns = () => ({ userId: uuid().notNull(), orgId: uuid().notNull() });

const membershipReference = (table: { userId: AnyPgColumn; orgId: AnyPgColumn }) =>
  foreignKey({
    columns: [table.userId, table.orgId],
    foreignColumns: [memberships.userId, memberships.orgId],
  }).onDelete("cascade");

const signInColumns = () => ({
  ...membershipColumns(),
  issuer: text().notNull(),
  subject: text().notNull(),
  signedInAt: timestamptz().notNull(),
});

const accountReference = (table: { issuer: AnyPgColumn; subject: AnyPgColumn }) =>
  foreignKey({
    columns: [table.issuer, table.subject],
    foreignColumns: [accounts.issuer, accounts.subject],
  }).onDelete("cascade");

/** A group stays when its last member leaves, as spaces can still use it. */
export const groups = pgTable(
  "groups",
  {
    id: uuid()
      .primaryKey()
      .default(sql`uuidv7()`),
    orgId: uuid()
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    source: text({ enum: groupSources }).notNull(),
    name: text().notNull(),
  },
  (table) => [
    unique().on(table.orgId, table.source, table.name),
    unique().on(table.id, table.orgId),
    check("groups_source", sql`${table.source} in (${inList(groupSources)})`),
  ],
);

const groupReference = (table: { groupId: AnyPgColumn; orgId: AnyPgColumn }) =>
  foreignKey({
    columns: [table.groupId, table.orgId],
    foreignColumns: [groups.id, groups.orgId],
  });

export const membershipGroups = pgTable(
  "membership_groups",
  { ...membershipColumns(), groupId: uuid().notNull() },
  (table) => [
    primaryKey({ columns: [table.userId, table.orgId, table.groupId] }),
    membershipReference(table),
    groupReference(table).onDelete("cascade"),
    index().on(table.groupId),
  ],
);

export const spaces = pgTable(
  "spaces",
  {
    id: uuid()
      .primaryKey()
      .default(sql`uuidv7()`),
    orgId: uuid()
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    name: text().notNull(),
    audience: text({ enum: spaceAudiences }).notNull(),
    groupId: uuid(),
    createdAt: timestamptzDefaultNow(),
  },
  (table) => [
    unique().on(table.id, table.orgId),
    groupReference(table),
    index().on(table.orgId),
    index().on(table.groupId),
    check(
      "spaces_audience",
      sql`case ${table.audience} when 'group' then ${table.groupId} is not null when 'everyone' then ${table.groupId} is null else false end`,
    ),
  ],
);

export const orgEvents = pgTable(
  "org_events",
  {
    id: uuid()
      .primaryKey()
      .default(sql`uuidv7()`),
    orgId: uuid()
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    actorId: uuid().references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamptz()
      .notNull()
      .default(sql`clock_timestamp()`),
    detail: jsonb().$type<OrgEventDetail>().notNull(),
  },
  (table) => [index().on(table.orgId, table.createdAt, table.id), index().on(table.actorId)],
);

export const orgMembers = pgView("org_members").as((qb) => {
  const groupNames = qb
    .select({ name: groups.name })
    .from(membershipGroups)
    .innerJoin(groups, eq(groups.id, membershipGroups.groupId))
    .where(
      and(
        eq(membershipGroups.userId, memberships.userId),
        eq(membershipGroups.orgId, memberships.orgId),
      ),
    )
    .orderBy(groups.name);
  return qb
    .select({
      userId: memberships.userId,
      orgId: memberships.orgId,
      orgSlug: orgs.slug,
      role: memberships.role,
      email: users.email,
      name: users.name,
      groups: sql<string[]>`array${groupNames}`.as("groups"),
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .innerJoin(orgs, eq(orgs.id, memberships.orgId));
});

const authorizationRequestColumns = () => ({
  ...signInColumns(),
  clientId: text().notNull(),
  redirectUri: text().notNull(),
  codeChallenge: text().notNull(),
  state: text(),
  resource: text().notNull(),
  expiresAt: timestamptz().notNull(),
});

export const authorizationCodes = pgTable(
  "authorization_codes",
  {
    codeHash: text().primaryKey(),
    ...authorizationRequestColumns(),
    sharesFromChat: boolean().notNull().default(false),
    sendsFeedback: boolean().notNull().default(true),
  },
  (table) => [
    membershipReference(table),
    accountReference(table),
    index().on(table.userId, table.orgId),
    index().on(table.issuer, table.subject),
  ],
);

export const grants = pgTable(
  "grants",
  {
    id: uuid()
      .primaryKey()
      .default(sql`uuidv7()`),
    ...signInColumns(),
    clientId: text().notNull(),
    resource: text().notNull(),
    sharesFromChat: boolean().notNull().default(false),
    sendsFeedback: boolean().notNull().default(true),
    connectionHash: text().notNull().unique(),
    refreshTokenHash: text().notNull().unique(),
    previousRefreshTokenHash: text(),
    rotatedAt: timestamptz(),
    createdAt: timestamptzDefaultNow(),
    expiresAt: timestamptz().notNull(),
  },
  (table) => [
    membershipReference(table),
    accountReference(table),
    index().on(table.userId, table.createdAt),
    index().on(table.issuer, table.subject),
    index().on(table.expiresAt),
  ],
);

export const browserSessions = pgTable(
  "browser_sessions",
  {
    idHash: text().primaryKey(),
    publicId: uuid().notNull().defaultRandom().unique(),
    browser: text(),
    ...signInColumns(),
    expiresAt: timestamptz().notNull(),
  },
  (table) => [
    membershipReference(table),
    accountReference(table),
    index().on(table.userId),
    index().on(table.issuer, table.subject),
    index().on(table.expiresAt),
  ],
);

export const pendingConsents = pgTable(
  "pending_consents",
  {
    idHash: text().primaryKey(),
    sessionIdHash: text()
      .notNull()
      .references(() => browserSessions.idHash, { onDelete: "cascade" }),
    ...authorizationRequestColumns(),
  },
  (table) => [
    membershipReference(table),
    accountReference(table),
    index().on(table.userId),
    index().on(table.issuer, table.subject),
    index().on(table.sessionIdHash),
  ],
);

export const accessTokens = pgTable(
  "access_tokens",
  {
    tokenHash: text().primaryKey(),
    grantId: uuid()
      .notNull()
      .references(() => grants.id, { onDelete: "cascade" }),
    issuedAt: timestamptzDefaultNow(),
    expiresAt: timestamptz().notNull(),
  },
  (table) => [index().on(table.grantId), index().on(table.expiresAt)],
);

export const dioramas = pgTable(
  "dioramas",
  {
    id: uuid().primaryKey(),
    orgId: uuid()
      .notNull()
      .references(() => orgs.id),
    ownerId: uuid().references(() => users.id),
    spaceId: uuid(),
    // No foreign key: the diorama and its first version reference each other.
    currentVersionId: uuid().notNull(),
    accessVersion: integer().notNull().default(0),
    createdAt: timestamptzDefaultNow(),
    updatedAt: timestamptzDefaultNow(),
    archivedAt: timestamptz(),
    deletedAt: timestamptz(),
  },
  (table) => [
    unique().on(table.id, table.orgId),
    index().on(table.orgId),
    index().on(table.ownerId),
    index("dioramas_org_listed_index")
      .on(table.orgId, table.updatedAt, table.id)
      .where(sql`${table.archivedAt} is null and ${table.deletedAt} is null`),
    index("dioramas_listed_index")
      .on(table.ownerId, table.updatedAt, table.id)
      .where(sql`${table.archivedAt} is null and ${table.deletedAt} is null`),
    index("dioramas_archived_index")
      .on(table.ownerId, table.updatedAt, table.id)
      .where(sql`${table.archivedAt} is not null and ${table.deletedAt} is null`),
    index("dioramas_deleted_index")
      .on(table.ownerId, table.deletedAt, table.id)
      .where(isNotNull(table.deletedAt)),
    foreignKey({
      columns: [table.spaceId, table.orgId],
      foreignColumns: [spaces.id, spaces.orgId],
    }),
    index().on(table.spaceId),
    index("dioramas_space_listed_index")
      .on(table.spaceId, table.updatedAt, table.id)
      .where(sql`${table.archivedAt} is null and ${table.deletedAt} is null`),
    index("dioramas_space_archived_index")
      .on(table.spaceId, table.updatedAt, table.id)
      .where(sql`${table.archivedAt} is not null and ${table.deletedAt} is null`),
    index("dioramas_space_deleted_index")
      .on(table.spaceId, table.deletedAt, table.id)
      .where(isNotNull(table.deletedAt)),
    check("dioramas_one_owner", sql`(${table.ownerId} is null) <> (${table.spaceId} is null)`),
  ],
);

const accessSubjects = ["person", "everyone"] as const;

export const dioramaAccess = pgTable(
  "diorama_access",
  {
    dioramaId: uuid().notNull(),
    orgId: uuid().notNull(),
    subject: text({ enum: accessSubjects }).notNull(),
    userId: uuid(),
    role: text().$type<SharedRole>().notNull(),
    grantedBy: uuid().references(() => users.id, { onDelete: "set null" }),
    grantedAt: timestamptzDefaultNow(),
  },
  (table) => [
    unique().on(table.dioramaId, table.subject, table.userId).nullsNotDistinct(),
    foreignKey({
      columns: [table.dioramaId, table.orgId],
      foreignColumns: [dioramas.id, dioramas.orgId],
    }).onDelete("cascade"),
    // Not checked for everyone's entries, which have no user.
    membershipReference(table),
    index().on(table.userId, table.orgId, table.dioramaId),
    index().on(table.grantedBy),
    index("diorama_access_everyone_index")
      .on(table.orgId, table.dioramaId)
      .where(sql`${table.subject} = 'everyone'`),
    check("diorama_access_role", sql`${table.role} in (${inList(sharedRoleSchema.options)})`),
    check(
      "diorama_access_subject",
      sql`case ${table.subject} when 'person' then ${table.userId} is not null when 'everyone' then ${table.userId} is null else false end`,
    ),
  ],
);

export const guestAccess = pgTable(
  "guest_access",
  {
    dioramaId: uuid()
      .notNull()
      .references(() => dioramas.id, { onDelete: "cascade" }),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text().$type<GuestRole>().notNull(),
    invitedEmail: text(),
    grantedBy: uuid().references(() => users.id, { onDelete: "set null" }),
    grantedAt: timestamptzDefaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.dioramaId, table.userId] }),
    index().on(table.userId, table.dioramaId),
    index().on(table.grantedBy),
    check("guest_access_role", sql`${table.role} in (${inList(guestRoleSchema.options)})`),
  ],
);

export const sharingProposals = pgTable(
  "sharing_proposals",
  {
    id: uuid().primaryKey(),
    dioramaId: uuid()
      .notNull()
      .references(() => dioramas.id, { onDelete: "cascade" }),
    proposedBy: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    grantId: uuid()
      .notNull()
      .references(() => grants.id, { onDelete: "cascade" }),
    additions: jsonb().notNull(),
    status: text({ enum: proposalStatuses }).notNull().default("pending"),
    expiresAt: timestamptz().notNull(),
  },
  (table) => [
    index().on(table.dioramaId),
    index().on(table.proposedBy),
    index().on(table.grantId),
    index().on(table.expiresAt),
    check("sharing_proposals_status", sql`${table.status} in (${inList(proposalStatuses)})`),
  ],
);

export const feedbackReports = pgTable(
  "feedback_reports",
  {
    id: uuid()
      .primaryKey()
      .default(sql`uuidv7()`),
    createdAt: timestamptzDefaultNow(),
    serverVersion: text().notNull(),
    clientName: text(),
    clientVersion: text(),
    clientCapabilities: jsonb().$type<ClientCapability[]>(),
    report: jsonb().$type<FeedbackReport>().notNull(),
  },
  (table) => [index().on(table.createdAt, table.id)],
);

export const feedbackDetails = pgTable(
  "feedback_details",
  {
    reportId: uuid()
      .primaryKey()
      .references(() => feedbackReports.id, { onDelete: "cascade" }),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    details: text().notNull(),
    note: text(),
    userAgent: text(),
    expiresAt: timestamptz().notNull(),
  },
  (table) => [index().on(table.userId), index().on(table.expiresAt)],
);

export const invitations = pgTable(
  "invitations",
  {
    id: uuid()
      .primaryKey()
      .default(sql`uuidv7()`),
    tokenHash: text().notNull().unique(),
    dioramaId: uuid()
      .notNull()
      .references(() => dioramas.id, { onDelete: "cascade" }),
    email: text().notNull(),
    foldedEmail: text().notNull(),
    role: text().$type<GuestRole>().notNull(),
    invitedBy: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    sentAt: timestamptz(),
    expiresAt: timestamptz().notNull(),
  },
  (table) => [
    unique().on(table.dioramaId, table.foldedEmail),
    index().on(table.invitedBy),
    index().on(table.expiresAt),
    check("invitations_role", sql`${table.role} in (${inList(guestRoleSchema.options)})`),
  ],
);

export const emailCounts = pgTable(
  "email_counts",
  {
    counts: text().$type<EmailCounter["kind"]>().notNull(),
    subject: text().notNull(),
    windowStart: timestamptzDefaultNow(),
    count: integer().notNull(),
  },
  (table) => [primaryKey({ columns: [table.counts, table.subject] })],
);

export const emailOptOuts = pgTable("email_opt_outs", {
  foldedEmail: text().primaryKey(),
  optedOutAt: timestamptzDefaultNow(),
});

/** For the content server, which reads no others. */
export const liveDioramas = pgView("live_dioramas").as((qb) => {
  const { accessVersion: _, ...columns } = getColumns(dioramas);
  return qb.select(columns).from(dioramas).where(isNull(dioramas.deletedAt));
});

export const dioramaPins = pgTable(
  "diorama_pins",
  {
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    dioramaId: uuid()
      .notNull()
      .references(() => dioramas.id, { onDelete: "cascade" }),
    pinnedAt: timestamptzDefaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.dioramaId] }),
    index().on(table.userId, table.pinnedAt),
    index().on(table.dioramaId),
  ],
);

export const dioramaVersions = pgTable(
  "diorama_versions",
  {
    id: uuid().primaryKey(),
    dioramaId: uuid()
      .notNull()
      .references(() => dioramas.id, { onDelete: "cascade" }),
    number: integer().notNull(),
    title: text(),
    description: text(),
    thumbnailPath: text(),
    dataRules: jsonb().notNull().default([]),
    createdBy: uuid().references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamptzDefaultNow(),
  },
  (table) => [
    unique().on(table.dioramaId, table.number),
    unique().on(table.dioramaId, table.id),
    index().on(table.createdBy),
  ],
);

/** Named, as Drizzle shortens the default to a hash. */
const versionReference = (name: string, dioramaId: AnyPgColumn, versionId: AnyPgColumn) =>
  foreignKey({
    name,
    columns: [dioramaId, versionId],
    foreignColumns: [dioramaVersions.dioramaId, dioramaVersions.id],
  }).onDelete("cascade");

/** Grows only. The content server may add rows, never change or delete them. */
export const dioramaContributors = pgTable(
  "diorama_contributors",
  {
    dioramaId: uuid()
      .notNull()
      .references(() => dioramas.id, { onDelete: "cascade" }),
    /** Null for someone who can't be identified, such as a person whose account is gone. */
    userId: uuid().references(() => users.id, { onDelete: "set null" }),
    kind: text({ enum: contributionKinds }).notNull(),
  },
  (table) => [
    unique().on(table.dioramaId, table.userId, table.kind),
    index().on(table.userId),
    check("diorama_contributors_kind", sql`${table.kind} in (${inList(contributionKinds)})`),
  ],
);

export const dioramaFilesToDelete = pgTable(
  "diorama_files_to_delete",
  {
    dioramaId: uuid().primaryKey(),
    orgId: uuid()
      .notNull()
      .references(() => orgs.id),
    requestedAt: timestamptzDefaultNow(),
  },
  (table) => [index().on(table.orgId), index().on(table.requestedAt)],
);

/** Every file in the file store, published or not. A row is written before its file. */
export const storedFiles = pgTable(
  "stored_files",
  {
    // No foreign key: files are stored before their diorama exists, and deleted after it.
    dioramaId: uuid().notNull(),
    sha256: text().notNull(),
    orgId: uuid()
      .notNull()
      .references(() => orgs.id),
    size: integer().notNull(),
    /** Null once the cleanup finds a version that uses the file. */
    reservedAt: timestamptz().default(now),
    deletionLeaseId: uuid(),
    deletionLeaseExpiresAt: timestamptz(),
  },
  (table) => [
    primaryKey({ columns: [table.dioramaId, table.sha256] }),
    index().on(table.orgId),
    index().on(table.reservedAt).where(isNotNull(table.reservedAt)),
  ],
);

export const versionFiles = pgTable(
  "version_files",
  {
    versionId: uuid()
      .notNull()
      .references(() => dioramaVersions.id, { onDelete: "cascade" }),
    path: text().notNull(),
    sha256: text().notNull(),
    size: integer().notNull(),
    contentType: text().notNull(),
  },
  (table) => [primaryKey({ columns: [table.versionId, table.path] })],
);

export const drafts = pgTable(
  "drafts",
  {
    id: uuid().primaryKey(),
    tokenHash: text().notNull().unique(),
    tokenExpiresAt: timestamptz().notNull(),
    ...membershipColumns(),
    grantId: uuid()
      .notNull()
      .references(() => grants.id, { onDelete: "cascade" }),
    // No foreign key: a new diorama's id is reserved before the diorama exists.
    dioramaId: uuid().notNull(),
    baseVersionId: uuid(),
    revision: integer().notNull().default(0),
    expiresAt: timestamptz().notNull(),
  },
  (table) => [
    membershipReference(table),
    versionReference(
      "drafts_diorama_id_base_version_id_fkey",
      table.dioramaId,
      table.baseVersionId,
    ),
    index().on(table.userId, table.orgId),
    index().on(table.expiresAt),
    index().on(table.grantId),
    index().on(table.baseVersionId),
    index().on(table.dioramaId),
  ],
);

export const draftFiles = pgTable(
  "draft_files",
  {
    draftId: uuid()
      .notNull()
      .references(() => drafts.id, { onDelete: "cascade" }),
    path: text().notNull(),
    sha256: text().notNull(),
    size: integer().notNull(),
    contentType: text().notNull(),
  },
  (table) => [primaryKey({ columns: [table.draftId, table.path] })],
);

/** The content server can't read `drafts`, because that table holds token hashes. */
export const liveDrafts = pgView("live_drafts").as((qb) =>
  qb
    .select({
      id: drafts.id,
      userId: drafts.userId,
      orgId: drafts.orgId,
      dioramaId: drafts.dioramaId,
      baseVersionId: drafts.baseVersionId,
    })
    .from(drafts)
    .innerJoin(
      grants,
      and(
        eq(grants.id, drafts.grantId),
        eq(grants.userId, drafts.userId),
        eq(grants.orgId, drafts.orgId),
      ),
    )
    .where(and(gt(drafts.expiresAt, now), gt(grants.expiresAt, now))),
);

export const contentBootstraps = pgTable(
  "content_bootstraps",
  {
    tokenHash: text().primaryKey(),
    ...membershipColumns(),
    sessionIdHash: text().references(() => browserSessions.idHash, { onDelete: "cascade" }),
    grantId: uuid().references(() => grants.id, { onDelete: "cascade" }),
    frameAncestors: text().array().notNull(),
    /** A new diorama's draft has no row in `dioramas`. */
    dioramaId: uuid().notNull(),
    versionId: uuid(),
    draftId: uuid(),
    bindingHash: text(),
    expiresAt: timestamptz().notNull(),
  },
  (table) => [
    membershipReference(table),
    versionReference(
      "content_bootstraps_diorama_id_version_id_fkey",
      table.dioramaId,
      table.versionId,
    ),
    index().on(table.userId, table.orgId),
    index().on(table.expiresAt),
    index().on(table.sessionIdHash),
    index().on(table.versionId),
    index().on(table.grantId),
    check(
      "content_bootstraps_one_page",
      sql`(${table.versionId} is null) <> (${table.draftId} is null)`,
    ),
    check(
      "content_bootstraps_unframed_drafts",
      sql`${table.draftId} is null or cardinality(${table.frameAncestors}) = 0`,
    ),
    check(
      "content_bootstraps_one_holder",
      sql`(${table.sessionIdHash} is null) <> (${table.grantId} is null)`,
    ),
    check(
      "content_bootstraps_unbound_links",
      sql`${table.bindingHash} is not null or (${table.grantId} is not null and cardinality(${table.frameAncestors}) = 0)`,
    ),
  ],
);

export const downloadTokens = pgTable(
  "download_tokens",
  {
    tokenHash: text().primaryKey(),
    ...membershipColumns(),
    grantId: uuid()
      .notNull()
      .references(() => grants.id, { onDelete: "cascade" }),
    dioramaId: uuid()
      .notNull()
      .references(() => dioramas.id, { onDelete: "cascade" }),
    versionId: uuid().notNull(),
    expiresAt: timestamptz().notNull(),
  },
  (table) => [
    membershipReference(table),
    versionReference(
      "download_tokens_diorama_id_version_id_fkey",
      table.dioramaId,
      table.versionId,
    ),
    index().on(table.userId, table.orgId),
    index().on(table.dioramaId),
    index().on(table.versionId),
    index().on(table.grantId),
    index().on(table.expiresAt),
  ],
);

export const comments = pgTable(
  "comments",
  {
    id: uuid()
      .primaryKey()
      .default(sql`uuidv7()`),
    dioramaId: uuid()
      .notNull()
      .references(() => dioramas.id, { onDelete: "cascade" }),
    versionId: uuid().notNull(),
    threadId: uuid().references((): AnyPgColumn => comments.id, { onDelete: "cascade" }),
    authorId: uuid().references(() => users.id),
    agent: text(),
    /** No foreign key: comments outlive the grants that wrote them. */
    agentGrantId: uuid(),
    viaApp: text(),
    /** Follows commit order, which ids and times don't. */
    seq: integer().notNull(),
    body: text(),
    anchor: jsonb(),
    createdAt: timestamptzDefaultNow(),
    resolvedAt: timestamptz(),
    resolvedBy: uuid().references(() => users.id, { onDelete: "set null" }),
  },
  (table) => [
    versionReference("comments_diorama_id_version_id_fkey", table.dioramaId, table.versionId),
    index().on(table.dioramaId, table.createdAt),
    unique().on(table.dioramaId, table.seq),
    index().on(table.versionId),
    index().on(table.threadId),
    index().on(table.authorId, table.createdAt),
    index().on(table.resolvedBy),
    check(
      "comments_deleted",
      sql`(${table.authorId} is null) = (${table.body} is null) and (${table.authorId} is not null or ${table.threadId} is null)`,
    ),
  ],
);

/** One row per diorama with comments: the last number given. New comments lock it until they commit. */
export const commentFeeds = pgTable("comment_feeds", {
  dioramaId: uuid()
    .primaryKey()
    .references(() => dioramas.id, { onDelete: "cascade" }),
  seq: integer().notNull(),
});

export const eventSubscriptions = pgTable(
  "event_subscriptions",
  {
    id: text().primaryKey(),
    ...membershipColumns(),
    grantId: uuid()
      .notNull()
      .references(() => grants.id, { onDelete: "cascade" }),
    dioramaId: uuid()
      .notNull()
      .references(() => dioramas.id, { onDelete: "cascade" }),
    url: text().notNull(),
    sealedSecret: text().notNull(),
    expiresAt: timestamptz().notNull(),
    /** The last comment that the endpoint accepted or refused for good. */
    cursor: integer().notNull(),
    /** New for each subscription row, so that comments sent again after a new subscribe get new message ids. */
    messageSalt: uuid().notNull().defaultRandom(),
    attempts: integer().notNull().default(0),
    nextAttemptAt: timestamptzDefaultNow(),
    leaseId: uuid(),
    leaseExpiresAt: timestamptz(),
    suspendedAt: timestamptz(),
    failedSince: timestamptz(),
    lastError: text({ enum: webhookErrors }),
    lastDeliveryAt: timestamptz(),
  },
  (table) => [
    membershipReference(table),
    index().on(table.userId, table.orgId),
    index().on(table.dioramaId),
    index().on(table.grantId),
    index().on(table.expiresAt),
    index().on(table.nextAttemptAt).where(isNull(table.suspendedAt)),
  ],
);

/** One row per diorama with page data: its last change number and usage. Writes lock it. */
export const pageData = pgTable("page_data", {
  dioramaId: uuid()
    .primaryKey()
    .references(() => dioramas.id, { onDelete: "cascade" }),
  seq: integer().notNull().default(0),
  documents: integer().notNull().default(0),
  bytes: integer().notNull().default(0),
});

// Authors are page data's user ids, kept as text: documents outlive their authors' accounts.
export const pageDocuments = pgTable(
  "page_documents",
  {
    dioramaId: uuid()
      .notNull()
      .references(() => pageData.dioramaId, { onDelete: "cascade" }),
    path: byteOrderedText().notNull(),
    collection: text().notNull(),
    data: jsonb().$type<DocumentData>().notNull(),
    version: integer().notNull(),
    bytes: integer().notNull(),
    createdBy: text().notNull(),
    updatedBy: text().notNull(),
    createdAt: millisecondsDefaultNow(),
    updatedAt: millisecondsDefaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.dioramaId, table.path] }),
    index().on(table.dioramaId, table.collection, table.path),
    index().on(table.dioramaId, table.updatedBy, table.bytes),
  ],
);

export const pageDataWrites = pgTable(
  "page_data_writes",
  {
    dioramaId: uuid()
      .notNull()
      .references(() => pageData.dioramaId, { onDelete: "cascade" }),
    seq: integer().notNull(),
    at: timestamptzDefaultNow(),
    authorId: text().notNull(),
    writes: integer().notNull(),
  },
  (table) => [primaryKey({ columns: [table.dioramaId, table.seq] })],
);
