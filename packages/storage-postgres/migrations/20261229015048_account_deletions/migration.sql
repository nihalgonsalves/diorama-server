CREATE TABLE "account_deletions" (
	"user_id" uuid PRIMARY KEY,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_run_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "orgs_to_delete" (
	"org_id" uuid PRIMARY KEY
);
--> statement-breakpoint
CREATE INDEX "comments_resolved_by_index" ON "comments" ("resolved_by");--> statement-breakpoint
CREATE INDEX "diorama_access_granted_by_index" ON "diorama_access" ("granted_by");--> statement-breakpoint
CREATE INDEX "diorama_contributors_user_id_index" ON "diorama_contributors" ("user_id");--> statement-breakpoint
CREATE INDEX "diorama_versions_created_by_index" ON "diorama_versions" ("created_by");--> statement-breakpoint
CREATE INDEX "dioramas_owner_id_index" ON "dioramas" ("owner_id");--> statement-breakpoint
CREATE INDEX "guest_access_granted_by_index" ON "guest_access" ("granted_by");--> statement-breakpoint
CREATE INDEX "invitations_invited_by_index" ON "invitations" ("invited_by");--> statement-breakpoint
ALTER TABLE "account_deletions" ADD CONSTRAINT "account_deletions_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "orgs_to_delete" ADD CONSTRAINT "orgs_to_delete_org_id_orgs_id_fkey" FOREIGN KEY ("org_id") REFERENCES "orgs"("id") ON DELETE CASCADE;