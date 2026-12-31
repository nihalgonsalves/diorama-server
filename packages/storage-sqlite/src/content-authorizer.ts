import { constants } from "node:sqlite";

type Access = {
  read?: readonly string[] | "all";
  write?: readonly ("insert" | "update" | "delete")[];
};

/** Limits columns only: a common table expression can have a view's name, and read any row. */
const views: Record<string, Record<string, readonly string[]>> = {
  live_dioramas: {
    dioramas: [
      "id",
      "org_id",
      "owner_id",
      "space_id",
      "current_version_id",
      "created_at",
      "updated_at",
      "archived_at",
      "deleted_at",
    ],
  },
  live_drafts: {
    drafts: ["id", "user_id", "org_id", "diorama_id", "base_version_id", "grant_id", "expires_at"],
  },
};

const tables: Record<string, Access> = {
  live_dioramas: { read: "all" },
  live_drafts: { read: "all" },
  // A personal org's page data has a limit, which counts deleted dioramas too.
  orgs: { read: ["id", "kind"] },
  dioramas: { read: ["id", "org_id"] },
  diorama_versions: { read: "all" },
  version_files: { read: "all" },
  draft_files: { read: "all" },
  download_tokens: { read: "all" },
  content_bootstraps: { read: "all", write: ["delete"] },
  browser_sessions: { read: ["id_hash", "user_id", "org_id", "expires_at"] },
  grants: { read: ["id", "user_id", "org_id", "expires_at"] },
  memberships: { read: ["user_id", "org_id"] },
  membership_groups: { read: ["user_id", "group_id"] },
  spaces: { read: ["id", "audience", "group_id"] },
  users: { read: ["id", "name"] },
  diorama_access: { read: ["diorama_id", "subject", "user_id", "role"] },
  guest_access: { read: ["diorama_id", "user_id", "role"] },
  diorama_contributors: { write: ["insert"] },
  page_data: { read: "all", write: ["insert", "update", "delete"] },
  page_documents: { read: "all", write: ["insert", "update", "delete"] },
  page_data_writes: { read: "all", write: ["insert", "update", "delete"] },
  changes: { read: "all", write: ["insert"] },
  guards: { write: ["insert"] },
  json_each: { read: "all" },
  // Not a table: the common table expression of page data's queries.
  matches: { read: "all" },
};

const canRead = (table: string, column: string, through: string | null) => {
  const allowed = tables[table]?.read;
  if (allowed === "all") return true;
  // A read of no column, such as `count(*)`, has an empty name.
  if (allowed && (column === "" || allowed.includes(column))) return true;
  return views[through ?? ""]?.[table]?.includes(column) ?? false;
};

const canWrite = (table: string, operation: "insert" | "update" | "delete") =>
  tables[table]?.write?.includes(operation) ?? false;

const isAllowed = (
  action: number,
  first: string | null,
  second: string | null,
  through: string | null,
) => {
  const table = first ?? "";
  switch (action) {
    case constants.SQLITE_SELECT:
    case constants.SQLITE_RECURSIVE:
    case constants.SQLITE_FUNCTION:
    case constants.SQLITE_TRANSACTION:
      return true;
    case constants.SQLITE_READ:
      return canRead(table, second ?? "", through);
    case constants.SQLITE_INSERT:
      return canWrite(table, "insert");
    case constants.SQLITE_UPDATE:
      return canWrite(table, "update");
    case constants.SQLITE_DELETE:
      return canWrite(table, "delete") || (table === "changes" && through === "changes_pruned");
    default:
      return false;
  }
};

/** The content server applies these limits to its own connection, so they don't stop other code in its process. */
export const authorizeContent = (
  action: number,
  first: string | null,
  second: string | null,
  _database: string | null,
  through: string | null,
) => (isAllowed(action, first, second, through) ? constants.SQLITE_OK : constants.SQLITE_DENY);
