import type { OrgStore } from "@diorama-server/core/orgs/org-store";
import { ne, sql } from "drizzle-orm";

import type { Database } from "./database.ts";
import { orgs } from "./schema.ts";

const orgColumns = { id: orgs.id, slug: orgs.slug, name: orgs.name };

export const createPostgresOrgStore = (db: Database): OrgStore => ({
  ensureSingleOrg: async ({ slug, name }) =>
    db.transaction(async (tx) => {
      await tx.execute(sql`lock table ${orgs} in share row exclusive mode`);
      const [other] = await tx
        .select({ slug: orgs.slug })
        .from(orgs)
        .where(ne(orgs.slug, slug))
        .limit(1);
      if (other) {
        throw new Error(
          `The database belongs to the organization "${other.slug}", not "${slug}". An organization's slug can't change.`,
        );
      }

      const [org] = await tx
        .insert(orgs)
        .values({ slug, name })
        .onConflictDoUpdate({ target: orgs.slug, set: { name } })
        .returning(orgColumns);
      if (!org) throw new Error("Upserting an org returned no row");
      return org;
    }),
});
