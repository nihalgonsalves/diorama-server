ALTER TABLE "sharing_proposals" DROP CONSTRAINT "sharing_proposals_diorama_id_key";--> statement-breakpoint
DROP INDEX "sharing_proposals_proposed_by_index";--> statement-breakpoint
ALTER TABLE "sharing_proposals" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "sharing_proposals" DROP COLUMN "client_name";--> statement-breakpoint
CREATE INDEX "sharing_proposals_diorama_id_index" ON "sharing_proposals" ("diorama_id");--> statement-breakpoint
CREATE INDEX "sharing_proposals_proposed_by_created_at_index" ON "sharing_proposals" ("proposed_by","created_at");--> statement-breakpoint
ALTER TABLE "sharing_proposals" DROP CONSTRAINT "sharing_proposals_status", ADD CONSTRAINT "sharing_proposals_status" CHECK ("status" in ('pending', 'approved', 'denied', 'replaced'));