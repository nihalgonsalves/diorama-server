import type { OrgStore } from "@diorama-server/core/orgs/org-store";
import { eq, ne, or, sql } from "drizzle-orm";

import type { Database } from "./database.ts";
import { orgs } from "./schema.ts";

const orgColumns = { id: orgs.id, slug: orgs.slug, name: orgs.name, kind: orgs.kind };

export const createPostgresOrgStore = (db: Database): OrgStore => ({
  ensureSingleOrg: async ({ slug, name }) =>
    db.transaction(async (tx) => {
      await tx.execute(sql`lock table ${orgs} in share row exclusive mode`);
      const [other] = await tx
        .select({ slug: orgs.slug, kind: orgs.kind })
        .from(orgs)
        .where(or(ne(orgs.slug, slug), eq(orgs.kind, "personal")))
        .limit(1);
      if (other?.kind === "personal") {
        throw new Error(
          "The database has personal organisations, so it belongs to a deployment with ORG_MODE=hosted. Use another database for ORG_MODE=single.",
        );
      }
      if (other) {
        throw new Error(
          `The database belongs to the organisation "${other.slug}", not "${slug}". An organisation's slug can't change.`,
        );
      }

      const [org] = await tx
        .insert(orgs)
        .values({ slug, name, kind: "team" })
        .onConflictDoUpdate({ target: orgs.slug, set: { name } })
        .returning(orgColumns);
      if (!org) throw new Error("Upserting an org returned no row");
      return org;
    }),

  ensureNoTeamOrgs: async () => {
    const [team] = await db
      .select({ slug: orgs.slug })
      .from(orgs)
      .where(eq(orgs.kind, "team"))
      .limit(1);
    if (team) {
      throw new Error(
        `The database belongs to the organisation "${team.slug}" of a deployment with ORG_MODE=single. Use another database for ORG_MODE=hosted.`,
      );
    }
  },

  getOrg: async (orgId) => {
    const [org] = await db.select(orgColumns).from(orgs).where(eq(orgs.id, orgId));
    if (!org) throw new Error(`There is no org ${orgId}`);
    return org;
  },
});
