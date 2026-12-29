import { displayName } from "@diorama-server/core/auth/display-names";
import type { ReadDocument, StoredDocument } from "@diorama-server/core/data/data-writes";
import { type PrivateUsage, withPeople } from "@diorama-server/core/data/private-areas";

import { emailForOwnerOf } from "./columns.ts";
import type { Database } from "./database.ts";
import { isAmong } from "./expressions.ts";
import { users } from "./schema.ts";

export const displayNamesOf = async (db: Database, userIds: string[]) => {
  const found = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(isAmong(users.id, userIds));
  return new Map(found.map(({ id, name }) => [id, displayName(name)]));
};

export const withAuthorNames = async (
  db: Database,
  documents: StoredDocument[],
): Promise<ReadDocument[]> => {
  if (documents.length === 0) return [];
  const authorIds = new Set(
    documents.flatMap(({ createdBy, updatedBy }) => [createdBy, updatedBy]),
  );
  const names = await displayNamesOf(db, [...authorIds]);
  const author = (id: string) => ({ id, name: names.get(id) ?? null });
  return documents.map((document) => ({
    ...document,
    createdBy: author(document.createdBy),
    updatedBy: author(document.updatedBy),
  }));
};

export const namePrivateAreas = async (
  db: Database,
  diorama: { id: string; orgId: string },
  areas: readonly PrivateUsage[],
) => {
  const people = await db
    .select({ id: users.id, name: users.name, email: emailForOwnerOf(diorama) })
    .from(users)
    .where(
      isAmong(
        users.id,
        areas.map(({ userId }) => userId),
      ),
    );
  return withPeople(areas, people);
};
