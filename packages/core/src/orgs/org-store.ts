import { z } from "zod";

export const orgSlugSchema = z
  .string()
  .max(40)
  .regex(
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    "A slug has lowercase letters, digits and single hyphens between them",
  );

export const orgKinds = ["team", "personal"] as const;

export type Org = {
  id: string;
  slug: string;
  name: string;
  kind: (typeof orgKinds)[number];
};

export const sharesWithGuests = (kind: Org["kind"]) => kind === "personal";

export type OrgStore = {
  /**
   * The only org of a single-org deployment, created if the database has none. Updates its name.
   * Refuses a database whose org has another slug, as links contain the slug.
   */
  ensureSingleOrg: (org: { slug: string; name: string }) => Promise<Org>;
  ensureNoTeamOrgs: () => Promise<void>;
  getOrg: (orgId: string) => Promise<Org>;
};
