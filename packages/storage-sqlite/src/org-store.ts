import type { OrgStore } from "@diorama-server/core/orgs/org-store";
import { ne, notExists } from "drizzle-orm";

import { commitIf, type Database } from "./database.ts";
import { orgs } from "./schema.ts";

export const createSqliteOrgStore = (db: Database): OrgStore => ({
  ensureSingleOrg: async ({ slug, name }) => {
    const others = db.select({ slug: orgs.slug }).from(orgs).where(ne(orgs.slug, slug)).limit(1);
    const saved = await commitIf(
      db,
      notExists(others),
      db
        .insert(orgs)
        .values({ slug, name })
        .onConflictDoUpdate({ target: orgs.slug, set: { name } })
        .returning({ id: orgs.id, slug: orgs.slug, name: orgs.name }),
    );
    if (saved.type === "refused") {
      const [other] = await others;
      throw new Error(
        `The database belongs to the organization "${other?.slug}", not "${slug}". An organization's slug can't change.`,
      );
    }
    const [[org]] = saved.results;
    if (!org) throw new Error("Upserting an org returned no row");
    return org;
  },
});
