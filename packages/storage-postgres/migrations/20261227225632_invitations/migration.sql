CREATE TABLE "email_counts" (
	"counts" text,
	"subject" text,
	"window_start" timestamp with time zone DEFAULT now() NOT NULL,
	"count" integer NOT NULL,
	CONSTRAINT "email_counts_pkey" PRIMARY KEY("counts","subject")
);
--> statement-breakpoint
CREATE TABLE "email_opt_outs" (
	"folded_email" text PRIMARY KEY,
	"opted_out_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "guest_access" (
	"diorama_id" uuid,
	"user_id" uuid,
	"role" text NOT NULL,
	"invited_email" text,
	"granted_by" uuid,
	"granted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "guest_access_pkey" PRIMARY KEY("diorama_id","user_id"),
	CONSTRAINT "guest_access_role" CHECK ("role" in ('viewer', 'commenter'))
);
--> statement-breakpoint
CREATE TABLE "invitations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"token_hash" text NOT NULL UNIQUE,
	"diorama_id" uuid NOT NULL,
	"email" text NOT NULL,
	"folded_email" text NOT NULL,
	"role" text NOT NULL,
	"invited_by" uuid NOT NULL,
	"sent_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "invitations_diorama_id_folded_email_unique" UNIQUE("diorama_id","folded_email"),
	CONSTRAINT "invitations_role" CHECK ("role" in ('viewer', 'commenter'))
);
--> statement-breakpoint
CREATE INDEX "guest_access_user_id_diorama_id_index" ON "guest_access" ("user_id","diorama_id");--> statement-breakpoint
CREATE INDEX "invitations_expires_at_index" ON "invitations" ("expires_at");--> statement-breakpoint
CREATE INDEX "page_documents_diorama_id_updated_by_bytes_index" ON "page_documents" ("diorama_id","updated_by","bytes");--> statement-breakpoint
ALTER TABLE "guest_access" ADD CONSTRAINT "guest_access_diorama_id_dioramas_id_fkey" FOREIGN KEY ("diorama_id") REFERENCES "dioramas"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "guest_access" ADD CONSTRAINT "guest_access_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "guest_access" ADD CONSTRAINT "guest_access_granted_by_users_id_fkey" FOREIGN KEY ("granted_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_diorama_id_dioramas_id_fkey" FOREIGN KEY ("diorama_id") REFERENCES "dioramas"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_invited_by_users_id_fkey" FOREIGN KEY ("invited_by") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'diorama_content') THEN
    RAISE WARNING 'Role diorama_content is missing: create it (NOLOGIN) and run this migration''s grants by hand for the content server';
    RETURN;
  END IF;
  GRANT SELECT (diorama_id, user_id, role) ON guest_access TO diorama_content;
END
$$;
