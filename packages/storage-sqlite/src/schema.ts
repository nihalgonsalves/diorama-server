import { randomUUIDv7 } from "node:crypto";

import { groupSources, orgRoles } from "@diorama-server/core/auth/principal";
import {
  type GuestRole,
  guestRoleSchema,
  type SharedRole,
  sharedRoleSchema,
} from "@diorama-server/core/auth/roles";
import type { ChangeTopic } from "@diorama-server/core/changes/change-feed";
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
  type AnySQLiteColumn,
  check,
  customType,
  foreignKey,
  index,
  integer,
  primaryKey,
  sqliteTableCreator,
  sqliteView,
  text,
  unique,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

import { now } from "./expressions.ts";

const table = sqliteTableCreator((name) => name, "snake_case");

const uuid = () => text();
const newId = () => uuid().primaryKey().$defaultFn(randomUUIDv7);
const boolean = () => integer({ mode: "boolean" });
const json = () => text({ mode: "json" });

const instant = customType<{ data: Temporal.Instant; driverData: number }>({
  dataType: () => "integer",
  toDriver: (time) => time.epochMilliseconds,
  fromDriver: (value) => Temporal.Instant.fromEpochMilliseconds(value),
});

const instantDefaultNow = () => instant().notNull().default(now);

const inList = (values: readonly string[]) =>
  sql.raw(values.map((value) => `'${value}'`).join(", "));

/** A batch inserts here to roll back, if what it depends on has changed. It never holds a row. */
export const guards = table("guards", { holds: integer().notNull() }, (row) => [
  check("guard_holds", sql`${row.holds} = 1`),
]);

export const changes = table("changes", {
  id: integer().primaryKey({ autoIncrement: true }),
  subjectId: uuid().notNull(),
  topic: text().$type<ChangeTopic>().notNull(),
  change: json().notNull(),
});

export const orgs = table("orgs", {
  id: newId(),
  slug: text().notNull().unique(),
  name: text().notNull(),
  // SQLite can't add a required column to a table with rows unless it has a default.
  kind: text({ enum: orgKinds }).notNull().default("team"),
  createdAt: instantDefaultNow(),
});

export const orgPublishes = table("org_publishes", {
  orgId: uuid()
    .primaryKey()
    .references(() => orgs.id, { onDelete: "cascade" }),
  windowStart: instantDefaultNow(),
  count: integer().notNull(),
});

export const users = table(
  "users",
  {
    id: newId(),
    email: text(),
    foldedEmail: text(),
    emailVerified: boolean().notNull().default(false),
    name: text(),
    createdAt: instantDefaultNow(),
    updatedAt: instantDefaultNow(),
  },
  (row) => [index("users_folded_email_index").on(row.foldedEmail)],
);

export const accounts = table(
  "accounts",
  {
    issuer: text().notNull(),
    subject: text().notNull(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: instantDefaultNow(),
    lastSignedInAt: instantDefaultNow(),
    accessEndedAt: instant(),
    sealedRefreshToken: text(),
    providerConfirmedAt: instantDefaultNow(),
    providerInconclusiveAt: instant(),
    providerCheckFailedAt: instant(),
    providerCheckLeaseExpiresAt: instant(),
  },
  (row) => [
    primaryKey({ columns: [row.issuer, row.subject] }),
    index("accounts_user_id_index").on(row.userId),
  ],
);

export const accountDeletions = table("account_deletions", {
  userId: uuid()
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  requestedAt: instantDefaultNow(),
  lastRunAt: instant(),
});

export const orgsToDelete = table("orgs_to_delete", {
  orgId: uuid()
    .primaryKey()
    .references(() => orgs.id, { onDelete: "cascade" }),
});

export const memberships = table(
  "memberships",
  {
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    orgId: uuid()
      .notNull()
      .references(() => orgs.id),
    role: text({ enum: orgRoles }).notNull(),
    createdAt: instantDefaultNow(),
  },
  (row) => [
    primaryKey({ columns: [row.userId, row.orgId] }),
    index("memberships_org_id_index").on(row.orgId),
  ],
);

const membershipColumns = () => ({ userId: uuid().notNull(), orgId: uuid().notNull() });

const membershipReference = (row: { userId: AnySQLiteColumn; orgId: AnySQLiteColumn }) =>
  foreignKey({
    columns: [row.userId, row.orgId],
    foreignColumns: [memberships.userId, memberships.orgId],
  }).onDelete("cascade");

const signInColumns = () => ({
  ...membershipColumns(),
  issuer: text().notNull(),
  subject: text().notNull(),
  signedInAt: instant().notNull(),
});

const accountReference = (row: { issuer: AnySQLiteColumn; subject: AnySQLiteColumn }) =>
  foreignKey({
    columns: [row.issuer, row.subject],
    foreignColumns: [accounts.issuer, accounts.subject],
  }).onDelete("cascade");

/** A group stays when its last member leaves, as spaces can still use it. */
export const groups = table(
  "groups",
  {
    id: newId(),
    orgId: uuid()
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    source: text({ enum: groupSources }).notNull(),
    name: text().notNull(),
  },
  (row) => [
    unique().on(row.orgId, row.source, row.name),
    unique().on(row.id, row.orgId),
    check("groups_source", sql`${row.source} in (${inList(groupSources)})`),
  ],
);

const groupReference = (row: { groupId: AnySQLiteColumn; orgId: AnySQLiteColumn }) =>
  foreignKey({
    columns: [row.groupId, row.orgId],
    foreignColumns: [groups.id, groups.orgId],
  });

export const membershipGroups = table(
  "membership_groups",
  { ...membershipColumns(), groupId: uuid().notNull() },
  (row) => [
    primaryKey({ columns: [row.userId, row.orgId, row.groupId] }),
    membershipReference(row),
    groupReference(row).onDelete("cascade"),
    index("membership_groups_group_id_index").on(row.groupId),
  ],
);

export const spaces = table(
  "spaces",
  {
    id: newId(),
    orgId: uuid()
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    name: text().notNull(),
    audience: text({ enum: spaceAudiences }).notNull(),
    groupId: uuid(),
    createdAt: instantDefaultNow(),
  },
  (row) => [
    unique().on(row.id, row.orgId),
    groupReference(row),
    index("spaces_org_id_index").on(row.orgId),
    index("spaces_group_id_index").on(row.groupId),
    check(
      "spaces_audience",
      sql`case ${row.audience} when 'group' then ${row.groupId} is not null when 'everyone' then ${row.groupId} is null else false end`,
    ),
  ],
);

export const orgEvents = table(
  "org_events",
  {
    id: newId(),
    orgId: uuid()
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    actorId: uuid().references(() => users.id, { onDelete: "set null" }),
    createdAt: instantDefaultNow(),
    detail: json().$type<OrgEventDetail>().notNull(),
  },
  (row) => [
    index("org_events_org_id_created_at_id_index").on(row.orgId, row.createdAt, row.id),
    index("org_events_actor_id_index").on(row.actorId),
  ],
);

const authorizationRequestColumns = () => ({
  ...signInColumns(),
  clientId: text().notNull(),
  redirectUri: text().notNull(),
  codeChallenge: text().notNull(),
  state: text(),
  resource: text().notNull(),
  expiresAt: instant().notNull(),
});

export const authorizationCodes = table(
  "authorization_codes",
  {
    codeHash: text().primaryKey(),
    ...authorizationRequestColumns(),
    sharesFromChat: boolean().notNull().default(false),
    sendsFeedback: boolean().notNull().default(true),
  },
  (row) => [
    membershipReference(row),
    accountReference(row),
    index("authorization_codes_user_id_org_id_index").on(row.userId, row.orgId),
    index("authorization_codes_issuer_subject_index").on(row.issuer, row.subject),
  ],
);

export const grants = table(
  "grants",
  {
    id: newId(),
    ...signInColumns(),
    clientId: text().notNull(),
    resource: text().notNull(),
    sharesFromChat: boolean().notNull().default(false),
    sendsFeedback: boolean().notNull().default(true),
    connectionHash: text().notNull(),
    refreshTokenHash: text().notNull().unique(),
    previousRefreshTokenHash: text(),
    rotatedAt: instant(),
    createdAt: instantDefaultNow(),
    expiresAt: instant().notNull(),
  },
  (row) => [
    membershipReference(row),
    accountReference(row),
    uniqueIndex("grants_connection_hash_index").on(row.connectionHash),
    index("grants_user_id_created_at_index").on(row.userId, row.createdAt),
    index("grants_issuer_subject_index").on(row.issuer, row.subject),
    index("grants_expires_at_index").on(row.expiresAt),
  ],
);

export const browserSessions = table(
  "browser_sessions",
  {
    idHash: text().primaryKey(),
    publicId: uuid()
      .notNull()
      .$defaultFn(() => crypto.randomUUID())
      .unique(),
    browser: text(),
    ...signInColumns(),
    expiresAt: instant().notNull(),
  },
  (row) => [
    membershipReference(row),
    accountReference(row),
    index("browser_sessions_user_id_index").on(row.userId),
    index("browser_sessions_issuer_subject_index").on(row.issuer, row.subject),
    index("browser_sessions_expires_at_index").on(row.expiresAt),
  ],
);

export const pendingConsents = table(
  "pending_consents",
  {
    idHash: text().primaryKey(),
    sessionIdHash: text()
      .notNull()
      .references(() => browserSessions.idHash, { onDelete: "cascade" }),
    ...authorizationRequestColumns(),
  },
  (row) => [
    membershipReference(row),
    accountReference(row),
    index("pending_consents_user_id_index").on(row.userId),
    index("pending_consents_issuer_subject_index").on(row.issuer, row.subject),
    index("pending_consents_session_id_hash_index").on(row.sessionIdHash),
  ],
);

export const accessTokens = table(
  "access_tokens",
  {
    tokenHash: text().primaryKey(),
    grantId: uuid()
      .notNull()
      .references(() => grants.id, { onDelete: "cascade" }),
    issuedAt: instantDefaultNow(),
    expiresAt: instant().notNull(),
  },
  (row) => [
    index("access_tokens_grant_id_index").on(row.grantId),
    index("access_tokens_expires_at_index").on(row.expiresAt),
  ],
);

export const dioramas = table(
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
    createdAt: instantDefaultNow(),
    updatedAt: instantDefaultNow(),
    archivedAt: instant(),
    deletedAt: instant(),
  },
  (row) => [
    unique().on(row.id, row.orgId),
    index("dioramas_org_id_index").on(row.orgId),
    index("dioramas_owner_id_index").on(row.ownerId),
    index("dioramas_org_listed_index")
      .on(row.orgId, row.updatedAt, row.id)
      .where(sql`${row.archivedAt} is null and ${row.deletedAt} is null`),
    index("dioramas_listed_index")
      .on(row.ownerId, row.updatedAt, row.id)
      .where(sql`${row.archivedAt} is null and ${row.deletedAt} is null`),
    index("dioramas_archived_index")
      .on(row.ownerId, row.updatedAt, row.id)
      .where(sql`${row.archivedAt} is not null and ${row.deletedAt} is null`),
    index("dioramas_deleted_index")
      .on(row.ownerId, row.deletedAt, row.id)
      .where(isNotNull(row.deletedAt)),
    foreignKey({
      columns: [row.spaceId, row.orgId],
      foreignColumns: [spaces.id, spaces.orgId],
    }),
    index("dioramas_space_id_index").on(row.spaceId),
    index("dioramas_space_listed_index")
      .on(row.spaceId, row.updatedAt, row.id)
      .where(sql`${row.archivedAt} is null and ${row.deletedAt} is null`),
    index("dioramas_space_archived_index")
      .on(row.spaceId, row.updatedAt, row.id)
      .where(sql`${row.archivedAt} is not null and ${row.deletedAt} is null`),
    index("dioramas_space_deleted_index")
      .on(row.spaceId, row.deletedAt, row.id)
      .where(isNotNull(row.deletedAt)),
    check("dioramas_one_owner", sql`(${row.ownerId} is null) <> (${row.spaceId} is null)`),
  ],
);

const accessSubjects = ["person", "everyone"] as const;

export const dioramaAccess = table(
  "diorama_access",
  {
    dioramaId: uuid().notNull(),
    orgId: uuid().notNull(),
    subject: text({ enum: accessSubjects }).notNull(),
    userId: uuid(),
    role: text().$type<SharedRole>().notNull(),
    grantedBy: uuid().references(() => users.id, { onDelete: "set null" }),
    grantedAt: instantDefaultNow(),
  },
  (row) => [
    uniqueIndex("diorama_access_subject_unique").on(
      row.dioramaId,
      row.subject,
      sql`coalesce(${row.userId}, '')`,
    ),
    foreignKey({
      columns: [row.dioramaId, row.orgId],
      foreignColumns: [dioramas.id, dioramas.orgId],
    }).onDelete("cascade"),
    // Not checked for everyone's entries, which have no user.
    membershipReference(row),
    index("diorama_access_user_id_org_id_diorama_id_index").on(
      row.userId,
      row.orgId,
      row.dioramaId,
    ),
    index("diorama_access_granted_by_index").on(row.grantedBy),
    index("diorama_access_everyone_index")
      .on(row.orgId, row.dioramaId)
      .where(sql`${row.subject} = 'everyone'`),
    check("diorama_access_role", sql`${row.role} in (${inList(sharedRoleSchema.options)})`),
    check(
      "diorama_access_subject",
      sql`case ${row.subject} when 'person' then ${row.userId} is not null when 'everyone' then ${row.userId} is null else false end`,
    ),
  ],
);

export const guestAccess = table(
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
    grantedAt: instantDefaultNow(),
  },
  (row) => [
    primaryKey({ columns: [row.dioramaId, row.userId] }),
    index("guest_access_user_id_diorama_id_index").on(row.userId, row.dioramaId),
    index("guest_access_granted_by_index").on(row.grantedBy),
    check("guest_access_role", sql`${row.role} in (${inList(guestRoleSchema.options)})`),
  ],
);

export const sharingProposals = table(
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
    additions: json().notNull(),
    status: text({ enum: proposalStatuses }).notNull().default("pending"),
    expiresAt: instant().notNull(),
  },
  (row) => [
    index("sharing_proposals_diorama_id_index").on(row.dioramaId),
    index("sharing_proposals_proposed_by_index").on(row.proposedBy),
    index("sharing_proposals_grant_id_index").on(row.grantId),
    index("sharing_proposals_expires_at_index").on(row.expiresAt),
    check("sharing_proposals_status", sql`${row.status} in (${inList(proposalStatuses)})`),
  ],
);

export const feedbackReports = table(
  "feedback_reports",
  {
    id: newId(),
    createdAt: instantDefaultNow(),
    serverVersion: text().notNull(),
    clientName: text(),
    clientVersion: text(),
    clientCapabilities: json().$type<ClientCapability[]>(),
    report: json().$type<FeedbackReport>().notNull(),
  },
  (row) => [index("feedback_reports_created_at_id_index").on(row.createdAt, row.id)],
);

export const feedbackDetails = table(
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
    expiresAt: instant().notNull(),
  },
  (row) => [
    index("feedback_details_user_id_index").on(row.userId),
    index("feedback_details_expires_at_index").on(row.expiresAt),
  ],
);

export const invitations = table(
  "invitations",
  {
    id: newId(),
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
    sentAt: instant(),
    expiresAt: instant().notNull(),
  },
  (row) => [
    uniqueIndex("invitations_diorama_id_folded_email_index").on(row.dioramaId, row.foldedEmail),
    index("invitations_invited_by_index").on(row.invitedBy),
    index("invitations_expires_at_index").on(row.expiresAt),
    check("invitations_role", sql`${row.role} in (${inList(guestRoleSchema.options)})`),
  ],
);

export const emailCounts = table(
  "email_counts",
  {
    counts: text().$type<EmailCounter["kind"]>().notNull(),
    subject: text().notNull(),
    windowStart: instantDefaultNow(),
    count: integer().notNull(),
  },
  (row) => [primaryKey({ columns: [row.counts, row.subject] })],
);

export const emailOptOuts = table("email_opt_outs", {
  foldedEmail: text().primaryKey(),
  optedOutAt: instantDefaultNow(),
});

export const liveDioramas = sqliteView("live_dioramas").as((qb) => {
  const { accessVersion: _, ...columns } = getColumns(dioramas);
  return qb.select(columns).from(dioramas).where(isNull(dioramas.deletedAt));
});

export const dioramaPins = table(
  "diorama_pins",
  {
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    dioramaId: uuid()
      .notNull()
      .references(() => dioramas.id, { onDelete: "cascade" }),
    pinnedAt: instantDefaultNow(),
  },
  (row) => [
    primaryKey({ columns: [row.userId, row.dioramaId] }),
    index("diorama_pins_user_id_pinned_at_index").on(row.userId, row.pinnedAt),
    index("diorama_pins_diorama_id_index").on(row.dioramaId),
  ],
);

export const dioramaVersions = table(
  "diorama_versions",
  {
    id: uuid().primaryKey(),
    dioramaId: uuid()
      .notNull()
      .references(() => dioramas.id, { onDelete: "cascade" }),
    number: integer().notNull(),
    title: text(),
    description: text(),
    searchText: text().notNull(),
    thumbnailPath: text(),
    dataRules: json().notNull().default([]),
    createdBy: uuid().references(() => users.id, { onDelete: "set null" }),
    createdAt: instantDefaultNow(),
  },
  (row) => [
    unique().on(row.dioramaId, row.number),
    unique().on(row.dioramaId, row.id),
    index("diorama_versions_created_by_index").on(row.createdBy),
  ],
);

const versionReference = (dioramaId: AnySQLiteColumn, versionId: AnySQLiteColumn) =>
  foreignKey({
    columns: [dioramaId, versionId],
    foreignColumns: [dioramaVersions.dioramaId, dioramaVersions.id],
  }).onDelete("cascade");

export const dioramaContributors = table(
  "diorama_contributors",
  {
    dioramaId: uuid()
      .notNull()
      .references(() => dioramas.id, { onDelete: "cascade" }),
    userId: uuid().references(() => users.id, { onDelete: "set null" }),
    kind: text({ enum: contributionKinds }).notNull(),
  },
  (row) => [
    unique().on(row.dioramaId, row.userId, row.kind),
    index("diorama_contributors_user_id_index").on(row.userId),
  ],
);

export const dioramaFilesToDelete = table(
  "diorama_files_to_delete",
  {
    dioramaId: uuid().primaryKey(),
    orgId: uuid()
      .notNull()
      .references(() => orgs.id),
    requestedAt: instantDefaultNow(),
  },
  (row) => [
    index("diorama_files_to_delete_org_id_index").on(row.orgId),
    index("diorama_files_to_delete_requested_at_index").on(row.requestedAt),
  ],
);

/** A row is written before its file. */
export const storedFiles = table(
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
    reservedAt: instant().default(now),
    deletionLeaseId: uuid(),
    deletionLeaseExpiresAt: instant(),
  },
  (row) => [
    primaryKey({ columns: [row.dioramaId, row.sha256] }),
    index("stored_files_org_id_index").on(row.orgId),
    index("stored_files_reserved_at_index").on(row.reservedAt).where(isNotNull(row.reservedAt)),
  ],
);

export const versionFiles = table(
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
  (row) => [primaryKey({ columns: [row.versionId, row.path] })],
);

export const drafts = table(
  "drafts",
  {
    id: uuid().primaryKey(),
    tokenHash: text().notNull().unique(),
    tokenExpiresAt: instant().notNull(),
    ...membershipColumns(),
    grantId: uuid()
      .notNull()
      .references(() => grants.id, { onDelete: "cascade" }),
    // No foreign key: a new diorama's id is reserved before the diorama exists.
    dioramaId: uuid().notNull(),
    baseVersionId: uuid(),
    revision: integer().notNull().default(0),
    expiresAt: instant().notNull(),
  },
  (row) => [
    membershipReference(row),
    versionReference(row.dioramaId, row.baseVersionId),
    index("drafts_user_id_org_id_index").on(row.userId, row.orgId),
    index("drafts_expires_at_index").on(row.expiresAt),
    index("drafts_grant_id_index").on(row.grantId),
    index("drafts_base_version_id_index").on(row.baseVersionId),
    index("drafts_diorama_id_index").on(row.dioramaId),
  ],
);

export const draftFiles = table(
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
  (row) => [primaryKey({ columns: [row.draftId, row.path] })],
);

/** The content server can't read `drafts`, because that table holds token hashes. */
export const liveDrafts = sqliteView("live_drafts").as((qb) =>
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

export const contentBootstraps = table(
  "content_bootstraps",
  {
    tokenHash: text().primaryKey(),
    ...membershipColumns(),
    sessionIdHash: text().references(() => browserSessions.idHash, { onDelete: "cascade" }),
    grantId: uuid().references(() => grants.id, { onDelete: "cascade" }),
    frameAncestors: json().$type<string[]>().notNull(),
    /** A new diorama's draft has no row in `dioramas`. */
    dioramaId: uuid().notNull(),
    versionId: uuid(),
    draftId: uuid(),
    bindingHash: text(),
    expiresAt: instant().notNull(),
  },
  (row) => [
    membershipReference(row),
    versionReference(row.dioramaId, row.versionId),
    index("content_bootstraps_user_id_org_id_index").on(row.userId, row.orgId),
    index("content_bootstraps_expires_at_index").on(row.expiresAt),
    index("content_bootstraps_session_id_hash_index").on(row.sessionIdHash),
    index("content_bootstraps_version_id_index").on(row.versionId),
    index("content_bootstraps_grant_id_index").on(row.grantId),
    check(
      "content_bootstraps_one_page",
      sql`(${row.versionId} is null) <> (${row.draftId} is null)`,
    ),
    check(
      "content_bootstraps_unframed_drafts",
      sql`${row.draftId} is null or json_array_length(${row.frameAncestors}) = 0`,
    ),
    check(
      "content_bootstraps_one_holder",
      sql`(${row.sessionIdHash} is null) <> (${row.grantId} is null)`,
    ),
    check(
      "content_bootstraps_unbound_links",
      sql`${row.bindingHash} is not null or (${row.grantId} is not null and json_array_length(${row.frameAncestors}) = 0)`,
    ),
  ],
);

export const downloadTokens = table(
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
    expiresAt: instant().notNull(),
  },
  (row) => [
    membershipReference(row),
    versionReference(row.dioramaId, row.versionId),
    index("download_tokens_user_id_org_id_index").on(row.userId, row.orgId),
    index("download_tokens_diorama_id_index").on(row.dioramaId),
    index("download_tokens_version_id_index").on(row.versionId),
    index("download_tokens_grant_id_index").on(row.grantId),
    index("download_tokens_expires_at_index").on(row.expiresAt),
  ],
);

export const comments = table(
  "comments",
  {
    id: newId(),
    dioramaId: uuid()
      .notNull()
      .references(() => dioramas.id, { onDelete: "cascade" }),
    versionId: uuid().notNull(),
    threadId: uuid().references((): AnySQLiteColumn => comments.id, { onDelete: "cascade" }),
    authorId: uuid().references(() => users.id),
    agent: text(),
    /** No foreign key: comments outlive the grants that wrote them. */
    agentGrantId: uuid(),
    viaApp: text(),
    /** Follows commit order, which ids and times don't. */
    seq: integer().notNull(),
    body: text(),
    anchor: json(),
    createdAt: instantDefaultNow(),
    resolvedAt: instant(),
    resolvedBy: uuid().references(() => users.id, { onDelete: "set null" }),
  },
  (row) => [
    versionReference(row.dioramaId, row.versionId),
    index("comments_diorama_id_created_at_index").on(row.dioramaId, row.createdAt),
    unique().on(row.dioramaId, row.seq),
    index("comments_version_id_index").on(row.versionId),
    index("comments_thread_id_index").on(row.threadId),
    index("comments_author_id_created_at_index").on(row.authorId, row.createdAt),
    index("comments_resolved_by_index").on(row.resolvedBy),
    check(
      "comments_deleted",
      sql`(${row.authorId} is null) = (${row.body} is null) and (${row.authorId} is not null or ${row.threadId} is null)`,
    ),
  ],
);

export const commentFeeds = table("comment_feeds", {
  dioramaId: uuid()
    .primaryKey()
    .references(() => dioramas.id, { onDelete: "cascade" }),
  seq: integer().notNull(),
});

export const eventSubscriptions = table(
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
    expiresAt: instant().notNull(),
    cursor: integer().notNull(),
    /** New for each subscription row, so that comments sent again after a new subscribe get new message ids. */
    messageSalt: uuid()
      .notNull()
      .$defaultFn(() => crypto.randomUUID()),
    attempts: integer().notNull().default(0),
    nextAttemptAt: instantDefaultNow(),
    leaseId: uuid(),
    leaseExpiresAt: instant(),
    suspendedAt: instant(),
    failedSince: instant(),
    lastError: text({ enum: webhookErrors }),
    lastDeliveryAt: instant(),
  },
  (row) => [
    membershipReference(row),
    index("event_subscriptions_user_id_org_id_index").on(row.userId, row.orgId),
    index("event_subscriptions_diorama_id_index").on(row.dioramaId),
    index("event_subscriptions_grant_id_index").on(row.grantId),
    index("event_subscriptions_expires_at_index").on(row.expiresAt),
    index("event_subscriptions_next_attempt_at_index")
      .on(row.nextAttemptAt)
      .where(isNull(row.suspendedAt)),
  ],
);

/** On Workers, migrations don't reach the `page_*` tables: see `storage-cloudflare/AGENTS.md`. */
export const pageData = table("page_data", {
  dioramaId: uuid()
    .primaryKey()
    .references(() => dioramas.id, { onDelete: "cascade" }),
  seq: integer().notNull().default(0),
  documents: integer().notNull().default(0),
  bytes: integer().notNull().default(0),
});

// Authors are page data's user ids, kept as text: documents outlive their authors' accounts.
export const pageDocuments = table(
  "page_documents",
  {
    dioramaId: uuid()
      .notNull()
      .references(() => pageData.dioramaId, { onDelete: "cascade" }),
    path: text().notNull(),
    collection: text().notNull(),
    data: json().$type<DocumentData>().notNull(),
    version: integer().notNull(),
    bytes: integer().notNull(),
    createdBy: text().notNull(),
    updatedBy: text().notNull(),
    createdAt: instantDefaultNow(),
    updatedAt: instantDefaultNow(),
  },
  (row) => [
    primaryKey({ columns: [row.dioramaId, row.path] }),
    index("page_documents_diorama_id_collection_path_index").on(
      row.dioramaId,
      row.collection,
      row.path,
    ),
    index("page_documents_diorama_id_updated_by_bytes_index").on(
      row.dioramaId,
      row.updatedBy,
      row.bytes,
    ),
  ],
);

export const pageDataWrites = table(
  "page_data_writes",
  {
    dioramaId: uuid()
      .notNull()
      .references(() => pageData.dioramaId, { onDelete: "cascade" }),
    seq: integer().notNull(),
    at: instantDefaultNow(),
    authorId: text().notNull(),
    writes: integer().notNull(),
  },
  (row) => [primaryKey({ columns: [row.dioramaId, row.seq] })],
);
