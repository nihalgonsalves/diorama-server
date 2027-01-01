ALTER TABLE "authorization_codes" ADD COLUMN "sends_feedback" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "grants" ADD COLUMN "sends_feedback" boolean DEFAULT true NOT NULL;