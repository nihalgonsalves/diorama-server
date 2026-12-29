import type { DocumentData, WriteBatch } from "@diorama-server/protocol/data";
import type { PageDocument } from "@diorama-server/protocol/data-api";

import { typeId } from "../type-ids.ts";

export const maxDocumentBytes = 64 * 1024;

export type StoredDocument = {
  path: string;
  data: DocumentData;
  /** The change that last wrote it. Change numbers count across the diorama, so they are never reused, even after a delete. */
  version: number;
  /** What it counts for in quotas: its data, and the copies of its path. */
  bytes: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Temporal.Instant;
  updatedAt: Temporal.Instant;
};

export type DocumentAuthor = { id: string; name: string | null };

export type ReadDocument = Omit<StoredDocument, "createdBy" | "updatedBy"> & {
  createdBy: DocumentAuthor;
  updatedBy: DocumentAuthor;
};

const timeText = (time: Temporal.Instant) => time.toString({ fractionalSecondDigits: 3 });

const pageAuthor = ({ id, name }: DocumentAuthor) => ({ id: typeId("usr", id), name });

export const pageDocument = ({
  path,
  data,
  version,
  createdBy,
  updatedBy,
  createdAt,
  updatedAt,
}: ReadDocument): PageDocument => ({
  path,
  data,
  version,
  createdBy: pageAuthor(createdBy),
  updatedBy: pageAuthor(updatedBy),
  createdAt: timeText(createdAt),
  updatedAt: timeText(updatedAt),
});

export type DocumentChange = { path: string; document: StoredDocument | null };

export type WriteResult =
  | { outcome: "written"; version: number; changes: DocumentChange[] }
  | { outcome: "conflict"; path: string; currentVersion: number | null }
  | { outcome: "too-large"; path: string };

const encoder = new TextEncoder();

/** Postgres writes numbers without exponents, so 1e300 takes 301 digits. */
const withoutExponents = (_key: string, value: unknown) => {
  const exponent = typeof value === "number" && /e[+-](\d+)$/.exec(String(value))?.[1];
  return typeof exponent === "string" ? "0".repeat(Number(exponent) + 17) : value;
};

const documentBytes = (data: DocumentData) =>
  encoder.encode(JSON.stringify(data, withoutExponents)).byteLength;

/** Postgres stores a path in the row and its indexes, so documents with little data still take space. */
const storedPathCopies = 5;
const pathBytes = (path: string) => encoder.encode(path).byteLength * storedPathCopies;

/** Either every write applies, or none does. */
export const applyWrites = (
  { writes }: WriteBatch,
  current: ReadonlyMap<string, StoredDocument>,
  { version, authorId, at }: { version: number; authorId: string; at: Temporal.Instant },
): WriteResult => {
  const changes: DocumentChange[] = [];
  for (const write of writes) {
    const existing = current.get(write.path);
    const currentVersion = existing?.version ?? null;
    if (currentVersion !== write.ifVersion) {
      return { outcome: "conflict", path: write.path, currentVersion };
    }
    if (write.op === "delete") {
      changes.push({ path: write.path, document: null });
      continue;
    }
    const data = write.op === "update" ? { ...existing?.data, ...write.data } : write.data;
    const dataBytes = documentBytes(data);
    if (dataBytes > maxDocumentBytes) {
      return { outcome: "too-large", path: write.path };
    }
    changes.push({
      path: write.path,
      document: {
        path: write.path,
        data,
        version,
        bytes: dataBytes + pathBytes(write.path),
        createdBy: existing?.createdBy ?? authorId,
        updatedBy: authorId,
        createdAt: existing?.createdAt ?? at,
        updatedAt: at,
      },
    });
  }
  return { outcome: "written", version, changes };
};
