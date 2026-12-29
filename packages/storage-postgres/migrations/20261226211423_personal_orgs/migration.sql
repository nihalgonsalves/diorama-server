CREATE TABLE "org_publishes" (
	"org_id" uuid PRIMARY KEY,
	"window_start" timestamp with time zone DEFAULT now() NOT NULL,
	"count" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "orgs" ADD COLUMN "kind" text DEFAULT 'team' NOT NULL;--> statement-breakpoint
ALTER TABLE "orgs" ALTER COLUMN "kind" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "orgs" ADD CONSTRAINT "orgs_kind" CHECK ("kind" in ('team', 'personal'));--> statement-breakpoint
ALTER TABLE "org_publishes" ADD CONSTRAINT "org_publishes_org_id_orgs_id_fkey" FOREIGN KEY ("org_id") REFERENCES "orgs"("id") ON DELETE CASCADE;--> statement-breakpoint
-- These let the content server add up a personal org's page data, deleted dioramas included.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'diorama_content') THEN
    RAISE WARNING 'Role diorama_content is missing: create it (NOLOGIN) and run this migration''s grants by hand for the content server';
    RETURN;
  END IF;
  GRANT SELECT (id, kind) ON orgs TO diorama_content;
  GRANT SELECT (id, org_id) ON dioramas TO diorama_content;
END
$$;
