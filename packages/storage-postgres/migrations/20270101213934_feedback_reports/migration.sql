CREATE TABLE "feedback_details" (
	"report_id" uuid PRIMARY KEY,
	"user_id" uuid NOT NULL,
	"details" text NOT NULL,
	"note" text,
	"user_agent" text,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "feedback_reports" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"server_version" text NOT NULL,
	"client_name" text,
	"client_version" text,
	"client_capabilities" jsonb,
	"report" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "authorization_codes" ADD COLUMN "sends_feedback" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "grants" ADD COLUMN "sends_feedback" boolean DEFAULT true NOT NULL;--> statement-breakpoint
CREATE INDEX "feedback_details_user_id_index" ON "feedback_details" ("user_id");--> statement-breakpoint
CREATE INDEX "feedback_details_expires_at_index" ON "feedback_details" ("expires_at");--> statement-breakpoint
CREATE INDEX "feedback_reports_created_at_id_index" ON "feedback_reports" ("created_at","id");--> statement-breakpoint
ALTER TABLE "feedback_details" ADD CONSTRAINT "feedback_details_report_id_feedback_reports_id_fkey" FOREIGN KEY ("report_id") REFERENCES "feedback_reports"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "feedback_details" ADD CONSTRAINT "feedback_details_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;