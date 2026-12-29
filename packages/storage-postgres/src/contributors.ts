import type { ContributionKind, Contributor } from "@diorama-server/core/dioramas/diorama-store";
import { and, asc, eq, sql } from "drizzle-orm";
import { type PgColumn, QueryBuilder } from "drizzle-orm/pg-core";
import { z } from "zod";

import { nameOfUser } from "./columns.ts";
import type { Database, Transaction } from "./database.ts";
import { valueFor } from "./expressions.ts";
import { dioramaContributors } from "./schema.ts";

const absent = z.null().transform(() => undefined);
const contributorSchema = z.object({
  id: z.string().or(absent),
  name: z.string().or(absent),
}) satisfies z.ZodType<Contributor>;

const unidentified: Contributor = { id: undefined, name: undefined };

/** Read in the statement that reads the content, so content never shows without its contributors. */
export const contentContributorsOf = (dioramaId: PgColumn | string, viewerOrgId: string) => {
  const contributor = sql`json_build_object('id', ${dioramaContributors.userId}, 'name', ${nameOfUser(dioramaContributors.userId, viewerOrgId)})`;
  const contributors = new QueryBuilder()
    .select({
      all: sql`coalesce(json_agg(${contributor} order by ${dioramaContributors.userId}), '[]')`,
    })
    .from(dioramaContributors)
    .where(
      and(eq(dioramaContributors.dioramaId, dioramaId), eq(dioramaContributors.kind, "content")),
    );
  return sql`${contributors}`.mapWith((value: unknown) => z.array(contributorSchema).parse(value));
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
      hasContent: sql<boolean>`bool_or(${dioramaContributors.kind} = 'content')`,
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

/** Belongs in the transaction of the contribution itself. */
export const recordContributor = async (
  tx: Transaction,
  contributor: { dioramaId: string; userId: string; kind: ContributionKind },
) => tx.insert(dioramaContributors).values(contributor).onConflictDoNothing();

export const copyContentContributors = async (tx: Transaction, fromId: string, toId: string) =>
  tx.insert(dioramaContributors).select(
    tx
      .select({
        dioramaId: valueFor(dioramaContributors.dioramaId, toId),
        userId: dioramaContributors.userId,
        kind: dioramaContributors.kind,
      })
      .from(dioramaContributors)
      .where(
        and(eq(dioramaContributors.dioramaId, fromId), eq(dioramaContributors.kind, "content")),
      ),
  );
