CREATE TABLE "sharing_proposals" (
	"id" uuid PRIMARY KEY,
	"diorama_id" uuid NOT NULL UNIQUE,
	"proposed_by" uuid NOT NULL,
	"grant_id" uuid NOT NULL,
	"client_name" text NOT NULL,
	"additions" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "sharing_proposals_status" CHECK ("status" in ('pending', 'approved', 'denied'))
);
--> statement-breakpoint
CREATE INDEX "sharing_proposals_proposed_by_index" ON "sharing_proposals" ("proposed_by");--> statement-breakpoint
CREATE INDEX "sharing_proposals_grant_id_index" ON "sharing_proposals" ("grant_id");--> statement-breakpoint
CREATE INDEX "sharing_proposals_expires_at_index" ON "sharing_proposals" ("expires_at");--> statement-breakpoint
ALTER TABLE "sharing_proposals" ADD CONSTRAINT "sharing_proposals_diorama_id_dioramas_id_fkey" FOREIGN KEY ("diorama_id") REFERENCES "dioramas"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "sharing_proposals" ADD CONSTRAINT "sharing_proposals_proposed_by_users_id_fkey" FOREIGN KEY ("proposed_by") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "sharing_proposals" ADD CONSTRAINT "sharing_proposals_grant_id_grants_id_fkey" FOREIGN KEY ("grant_id") REFERENCES "grants"("id") ON DELETE CASCADE;