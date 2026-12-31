CREATE TABLE "groups" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"org_id" uuid NOT NULL,
	"source" text NOT NULL,
	"name" text NOT NULL,
	CONSTRAINT "groups_org_id_source_name_unique" UNIQUE("org_id","source","name"),
	CONSTRAINT "groups_id_org_id_unique" UNIQUE("id","org_id"),
	CONSTRAINT "groups_source" CHECK ("source" in ('provider'))
);
--> statement-breakpoint
CREATE TABLE "spaces" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"org_id" uuid NOT NULL,
	"name" text NOT NULL,
	"audience" text NOT NULL,
	"group_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "spaces_id_org_id_unique" UNIQUE("id","org_id"),
	CONSTRAINT "spaces_audience" CHECK (case "audience" when 'group' then "group_id" is not null when 'everyone' then "group_id" is null else false end)
);
--> statement-breakpoint
DROP VIEW "live_dioramas";--> statement-breakpoint
DROP VIEW "org_members";--> statement-breakpoint
ALTER TABLE "dioramas" ADD COLUMN "space_id" uuid;--> statement-breakpoint
ALTER TABLE "membership_groups" ADD COLUMN "group_id" uuid;--> statement-breakpoint
INSERT INTO "groups" ("org_id", "source", "name") SELECT DISTINCT "org_id", 'provider', "name" FROM "membership_groups";--> statement-breakpoint
UPDATE "membership_groups" SET "group_id" = "groups"."id" FROM "groups" WHERE "groups"."org_id" = "membership_groups"."org_id" AND "groups"."source" = 'provider' AND "groups"."name" = "membership_groups"."name";--> statement-breakpoint
ALTER TABLE "membership_groups" DROP COLUMN "name";--> statement-breakpoint
ALTER TABLE "membership_groups" ADD PRIMARY KEY ("user_id","org_id","group_id");--> statement-breakpoint
ALTER TABLE "diorama_versions" ALTER COLUMN "created_by" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "dioramas" ALTER COLUMN "owner_id" DROP NOT NULL;--> statement-breakpoint
CREATE INDEX "dioramas_space_id_index" ON "dioramas" ("space_id");--> statement-breakpoint
CREATE INDEX "dioramas_space_listed_index" ON "dioramas" ("space_id","updated_at","id") WHERE "archived_at" is null and "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "dioramas_space_archived_index" ON "dioramas" ("space_id","updated_at","id") WHERE "archived_at" is not null and "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "dioramas_space_deleted_index" ON "dioramas" ("space_id","deleted_at","id") WHERE ("deleted_at" is not null);--> statement-breakpoint
CREATE INDEX "membership_groups_group_id_index" ON "membership_groups" ("group_id");--> statement-breakpoint
CREATE INDEX "spaces_org_id_index" ON "spaces" ("org_id");--> statement-breakpoint
CREATE INDEX "spaces_group_id_index" ON "spaces" ("group_id");--> statement-breakpoint
ALTER TABLE "dioramas" ADD CONSTRAINT "dioramas_space_id_org_id_spaces_id_org_id_fkey" FOREIGN KEY ("space_id","org_id") REFERENCES "spaces"("id","org_id");--> statement-breakpoint
ALTER TABLE "groups" ADD CONSTRAINT "groups_org_id_orgs_id_fkey" FOREIGN KEY ("org_id") REFERENCES "orgs"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "membership_groups" ADD CONSTRAINT "membership_groups_group_id_org_id_groups_id_org_id_fkey" FOREIGN KEY ("group_id","org_id") REFERENCES "groups"("id","org_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "spaces" ADD CONSTRAINT "spaces_org_id_orgs_id_fkey" FOREIGN KEY ("org_id") REFERENCES "orgs"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "spaces" ADD CONSTRAINT "spaces_group_id_org_id_groups_id_org_id_fkey" FOREIGN KEY ("group_id","org_id") REFERENCES "groups"("id","org_id");--> statement-breakpoint
ALTER TABLE "diorama_versions" DROP CONSTRAINT "diorama_versions_created_by_users_id_fkey", ADD CONSTRAINT "diorama_versions_created_by_users_id_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "dioramas" ADD CONSTRAINT "dioramas_one_owner" CHECK (("owner_id" is null) <> ("space_id" is null));--> statement-breakpoint
CREATE VIEW "live_dioramas" AS (select "id", "org_id", "owner_id", "space_id", "current_version_id", "created_at", "updated_at", "archived_at", "deleted_at" from "dioramas" where ("dioramas"."deleted_at" is null));--> statement-breakpoint
CREATE VIEW "org_members" AS (select "memberships"."user_id", "memberships"."org_id", "orgs"."slug", "memberships"."role", "users"."email", "users"."name", array(select "groups"."name" from "membership_groups" inner join "groups" on "groups"."id" = "membership_groups"."group_id" where (("membership_groups"."user_id" = "memberships"."user_id") and ("membership_groups"."org_id" = "memberships"."org_id")) order by "groups"."name") as "groups" from "memberships" inner join "users" on "users"."id" = "memberships"."user_id" inner join "orgs" on "orgs"."id" = "memberships"."org_id");--> statement-breakpoint
CREATE TABLE "org_events" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"org_id" uuid NOT NULL,
	"actor_id" uuid,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"detail" jsonb NOT NULL
);
--> statement-breakpoint
CREATE INDEX "org_events_org_id_created_at_id_index" ON "org_events" ("org_id","created_at","id");--> statement-breakpoint
CREATE INDEX "org_events_actor_id_index" ON "org_events" ("actor_id");--> statement-breakpoint
ALTER TABLE "org_events" ADD CONSTRAINT "org_events_org_id_orgs_id_fkey" FOREIGN KEY ("org_id") REFERENCES "orgs"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "org_events" ADD CONSTRAINT "org_events_actor_id_users_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'diorama_content') THEN
    RAISE WARNING 'Role diorama_content is missing: create it (NOLOGIN) and run this migration''s grants by hand for the content server';
    RETURN;
  END IF;
  GRANT SELECT ON live_dioramas TO diorama_content;
  GRANT SELECT (id, audience, group_id) ON spaces TO diorama_content;
  GRANT SELECT (user_id, group_id) ON membership_groups TO diorama_content;
END
$$;
