CREATE TABLE "sharing_proposals" (
	"id" uuid PRIMARY KEY,
	"diorama_id" uuid NOT NULL,
	"proposed_by" uuid NOT NULL,
	"grant_id" uuid NOT NULL,
	"additions" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "sharing_proposals_status" CHECK ("status" in ('pending', 'approved', 'denied', 'replaced'))
);
--> statement-breakpoint
ALTER TABLE "authorization_codes" ADD COLUMN "shares_from_chat" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "grants" ADD COLUMN "shares_from_chat" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "sharing_proposals_diorama_id_index" ON "sharing_proposals" ("diorama_id");--> statement-breakpoint
CREATE INDEX "sharing_proposals_proposed_by_created_at_index" ON "sharing_proposals" ("proposed_by","created_at");--> statement-breakpoint
CREATE INDEX "sharing_proposals_grant_id_index" ON "sharing_proposals" ("grant_id");--> statement-breakpoint
CREATE INDEX "sharing_proposals_expires_at_index" ON "sharing_proposals" ("expires_at");--> statement-breakpoint
ALTER TABLE "sharing_proposals" ADD CONSTRAINT "sharing_proposals_diorama_id_dioramas_id_fkey" FOREIGN KEY ("diorama_id") REFERENCES "dioramas"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "sharing_proposals" ADD CONSTRAINT "sharing_proposals_proposed_by_users_id_fkey" FOREIGN KEY ("proposed_by") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "sharing_proposals" ADD CONSTRAINT "sharing_proposals_grant_id_grants_id_fkey" FOREIGN KEY ("grant_id") REFERENCES "grants"("id") ON DELETE CASCADE;