DELETE FROM "sharing_proposals" WHERE "status" = 'replaced';--> statement-breakpoint
DROP TABLE "person_searches";--> statement-breakpoint
DROP INDEX "sharing_proposals_proposed_by_created_at_index";--> statement-breakpoint
ALTER TABLE "drafts" DROP COLUMN "bytes_written";--> statement-breakpoint
ALTER TABLE "sharing_proposals" DROP COLUMN "created_at";--> statement-breakpoint
CREATE INDEX "sharing_proposals_proposed_by_index" ON "sharing_proposals" ("proposed_by");--> statement-breakpoint
ALTER TABLE "sharing_proposals" DROP CONSTRAINT "sharing_proposals_status", ADD CONSTRAINT "sharing_proposals_status" CHECK ("status" in ('pending', 'approved', 'denied'));