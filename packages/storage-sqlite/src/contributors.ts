import type { ContributionKind, Contributor } from "@diorama-server/core/dioramas/diorama-store";
import { jsonCodec } from "@diorama-server/core/json-codec";
import { and, asc, eq, sql } from "drizzle-orm";
import { type SQLiteColumn, QueryBuilder } from "drizzle-orm/sqlite-core";
import { z } from "zod";

import { nameOfUser } from "./columns.ts";
import type { Database } from "./database.ts";
import { valueFor } from "./expressions.ts";
import { dioramaContributors } from "./schema.ts";

const absent = z.null().transform(() => undefined);
const contributorSchema = z.object({
  id: z.string().or(absent),
  name: z.string().or(absent),
}) satisfies z.ZodType<Contributor>;

const contributorsJson = jsonCodec(z.array(contributorSchema));

const unidentified: Contributor = { id: undefined, name: undefined };

/** Read in the statement that reads the content, so content never shows without its contributors. */
export const contentContributorsOf = (dioramaId: SQLiteColumn | string, viewerOrgId: string) => {
  const contributor = sql`json_object('id', ${dioramaContributors.userId}, 'name', ${nameOfUser(dioramaContributors.userId, viewerOrgId)})`;
  const contributors = new QueryBuilder()
    .select({
      all: sql`json_group_array(${contributor} order by ${dioramaContributors.userId})`,
    })
    .from(dioramaContributors)
    .where(
      and(eq(dioramaContributors.dioramaId, dioramaId), eq(dioramaContributors.kind, "content")),
    );
  return sql`${contributors}`.mapWith((value: unknown) => contributorsJson.parse(value));
};

export const listContributors = async (
  db: Database,
  dioramaId: string,
  viewerOrgId: string,
): Promise<Contributor[]> => {
  const rows = await db
    .select({
      id: dioramaContributors.userId,
      name: nameOfUser(dioramaContributors.userId, viewerOrgId),
      hasContent: sql`max(${dioramaContributors.kind} = 'content')`.mapWith(Boolean),
    })
    .from(dioramaContributors)
    .where(eq(dioramaContributors.dioramaId, dioramaId))
    .groupBy(dioramaContributors.userId)
    .orderBy(asc(dioramaContributors.userId));
  const contributors = rows.map(({ id, name }) => ({
    id: id ?? undefined,
    name: name ?? undefined,
  }));
  const isContentAccountedFor = rows.some(({ hasContent }) => hasContent);
  return isContentAccountedFor ? contributors : [...contributors, unidentified];
};

export const recordContributor = (
  db: Database,
  contributor: { dioramaId: string; userId: string; kind: ContributionKind },
) => db.insert(dioramaContributors).values(contributor).onConflictDoNothing();

export const copyContentContributors = (db: Database, fromId: string | undefined, toId: string) =>
  db.insert(dioramaContributors).select(
    db
      .select({
        dioramaId: valueFor(dioramaContributors.dioramaId, toId),
        userId: dioramaContributors.userId,
        kind: dioramaContributors.kind,
      })
      .from(dioramaContributors)
      .where(
        and(
          fromId === undefined ? sql`false` : eq(dioramaContributors.dioramaId, fromId),
          eq(dioramaContributors.kind, "content"),
        ),
      ),
  );
