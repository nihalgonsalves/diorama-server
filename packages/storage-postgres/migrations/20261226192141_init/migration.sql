CREATE TABLE "access_tokens" (
	"token_hash" text PRIMARY KEY,
	"grant_id" uuid NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "accounts" (
	"issuer" text,
	"subject" text,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_signed_in_at" timestamp with time zone DEFAULT now() NOT NULL,
	"access_ended_at" timestamp with time zone,
	"sealed_refresh_token" text,
	"provider_confirmed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"provider_inconclusive_at" timestamp with time zone,
	"provider_check_failed_at" timestamp with time zone,
	"provider_check_lease_expires_at" timestamp with time zone,
	CONSTRAINT "accounts_pkey" PRIMARY KEY("issuer","subject")
);
--> statement-breakpoint
CREATE TABLE "authorization_codes" (
	"code_hash" text PRIMARY KEY,
	"user_id" uuid NOT NULL,
	"org_id" uuid NOT NULL,
	"issuer" text NOT NULL,
	"subject" text NOT NULL,
	"signed_in_at" timestamp with time zone NOT NULL,
	"client_id" text NOT NULL,
	"redirect_uri" text NOT NULL,
	"code_challenge" text NOT NULL,
	"state" text,
	"resource" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "browser_sessions" (
	"id_hash" text PRIMARY KEY,
	"public_id" uuid DEFAULT gen_random_uuid() NOT NULL UNIQUE,
	"browser" text,
	"user_id" uuid NOT NULL,
	"org_id" uuid NOT NULL,
	"issuer" text NOT NULL,
	"subject" text NOT NULL,
	"signed_in_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "comment_feeds" (
	"diorama_id" uuid PRIMARY KEY,
	"seq" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "comments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"diorama_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"thread_id" uuid,
	"author_id" uuid NOT NULL,
	"agent" text,
	"agent_grant_id" uuid,
	"via_app" text,
	"seq" integer NOT NULL,
	"body" text NOT NULL,
	"anchor" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" uuid,
	CONSTRAINT "comments_diorama_id_seq_unique" UNIQUE("diorama_id","seq")
);
--> statement-breakpoint
CREATE TABLE "content_bootstraps" (
	"token_hash" text PRIMARY KEY,
	"user_id" uuid NOT NULL,
	"org_id" uuid NOT NULL,
	"session_id_hash" text,
	"grant_id" uuid,
	"frame_ancestors" text[] NOT NULL,
	"diorama_id" uuid NOT NULL,
	"version_id" uuid,
	"draft_id" uuid,
	"binding_hash" text,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "content_bootstraps_one_page" CHECK (("version_id" is null) <> ("draft_id" is null)),
	CONSTRAINT "content_bootstraps_unframed_drafts" CHECK ("draft_id" is null or cardinality("frame_ancestors") = 0),
	CONSTRAINT "content_bootstraps_one_holder" CHECK (("session_id_hash" is null) <> ("grant_id" is null)),
	CONSTRAINT "content_bootstraps_unbound_links" CHECK ("binding_hash" is not null or ("grant_id" is not null and cardinality("frame_ancestors") = 0))
);
--> statement-breakpoint
CREATE TABLE "diorama_access" (
	"diorama_id" uuid NOT NULL,
	"org_id" uuid NOT NULL,
	"subject" text NOT NULL,
	"user_id" uuid,
	"role" text NOT NULL,
	"granted_by" uuid,
	"granted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "diorama_access_diorama_id_subject_user_id_unique" UNIQUE NULLS NOT DISTINCT("diorama_id","subject","user_id"),
	CONSTRAINT "diorama_access_role" CHECK ("role" in ('viewer', 'commenter', 'editor')),
	CONSTRAINT "diorama_access_subject" CHECK (case "subject" when 'person' then "user_id" is not null when 'everyone' then "user_id" is null else false end)
);
--> statement-breakpoint
CREATE TABLE "diorama_contributors" (
	"diorama_id" uuid NOT NULL,
	"user_id" uuid,
	"kind" text NOT NULL,
	CONSTRAINT "diorama_contributors_diorama_id_user_id_kind_unique" UNIQUE("diorama_id","user_id","kind"),
	CONSTRAINT "diorama_contributors_kind" CHECK ("kind" in ('content', 'data'))
);
--> statement-breakpoint
CREATE TABLE "diorama_files_to_delete" (
	"diorama_id" uuid PRIMARY KEY,
	"org_id" uuid NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "diorama_pins" (
	"user_id" uuid,
	"diorama_id" uuid,
	"pinned_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "diorama_pins_pkey" PRIMARY KEY("user_id","diorama_id")
);
--> statement-breakpoint
CREATE TABLE "diorama_versions" (
	"id" uuid PRIMARY KEY,
	"diorama_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"title" text,
	"description" text,
	"thumbnail_path" text,
	"data_rules" jsonb DEFAULT '[]' NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "diorama_versions_diorama_id_number_unique" UNIQUE("diorama_id","number"),
	CONSTRAINT "diorama_versions_diorama_id_id_unique" UNIQUE("diorama_id","id")
);
--> statement-breakpoint
CREATE TABLE "dioramas" (
	"id" uuid PRIMARY KEY,
	"org_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"current_version_id" uuid NOT NULL,
	"access_version" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "dioramas_id_org_id_unique" UNIQUE("id","org_id")
);
--> statement-breakpoint
CREATE TABLE "download_tokens" (
	"token_hash" text PRIMARY KEY,
	"user_id" uuid NOT NULL,
	"org_id" uuid NOT NULL,
	"grant_id" uuid NOT NULL,
	"diorama_id" uuid NOT NULL,
	"version_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "draft_files" (
	"draft_id" uuid,
	"path" text,
	"sha256" text NOT NULL,
	"size" integer NOT NULL,
	"content_type" text NOT NULL,
	CONSTRAINT "draft_files_pkey" PRIMARY KEY("draft_id","path")
);
--> statement-breakpoint
CREATE TABLE "drafts" (
	"id" uuid PRIMARY KEY,
	"token_hash" text NOT NULL UNIQUE,
	"token_expires_at" timestamp with time zone NOT NULL,
	"user_id" uuid NOT NULL,
	"org_id" uuid NOT NULL,
	"grant_id" uuid NOT NULL,
	"diorama_id" uuid NOT NULL,
	"base_version_id" uuid,
	"revision" integer DEFAULT 0 NOT NULL,
	"bytes_written" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "event_subscriptions" (
	"id" text PRIMARY KEY,
	"user_id" uuid NOT NULL,
	"org_id" uuid NOT NULL,
	"grant_id" uuid NOT NULL,
	"diorama_id" uuid NOT NULL,
	"url" text NOT NULL,
	"sealed_secret" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"cursor" integer NOT NULL,
	"message_salt" uuid DEFAULT gen_random_uuid() NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lease_id" uuid,
	"lease_expires_at" timestamp with time zone,
	"suspended_at" timestamp with time zone,
	"failed_since" timestamp with time zone,
	"last_error" text,
	"last_delivery_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "grants" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"user_id" uuid NOT NULL,
	"org_id" uuid NOT NULL,
	"issuer" text NOT NULL,
	"subject" text NOT NULL,
	"signed_in_at" timestamp with time zone NOT NULL,
	"client_id" text NOT NULL,
	"resource" text NOT NULL,
	"connection_hash" text NOT NULL UNIQUE,
	"refresh_token_hash" text NOT NULL UNIQUE,
	"previous_refresh_token_hash" text,
	"rotated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "membership_groups" (
	"user_id" uuid,
	"org_id" uuid,
	"name" text,
	CONSTRAINT "membership_groups_pkey" PRIMARY KEY("user_id","org_id","name")
);
--> statement-breakpoint
CREATE TABLE "memberships" (
	"user_id" uuid,
	"org_id" uuid,
	"role" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "memberships_pkey" PRIMARY KEY("user_id","org_id"),
	CONSTRAINT "memberships_role" CHECK ("role" in ('member', 'admin'))
);
--> statement-breakpoint
CREATE TABLE "orgs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"slug" text NOT NULL UNIQUE,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "page_data" (
	"diorama_id" uuid PRIMARY KEY,
	"seq" integer DEFAULT 0 NOT NULL,
	"documents" integer DEFAULT 0 NOT NULL,
	"bytes" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "page_data_writes" (
	"diorama_id" uuid,
	"seq" integer,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"author_id" text NOT NULL,
	"writes" integer NOT NULL,
	CONSTRAINT "page_data_writes_pkey" PRIMARY KEY("diorama_id","seq")
);
--> statement-breakpoint
CREATE TABLE "page_documents" (
	"diorama_id" uuid,
	"path" text COLLATE "C",
	"collection" text NOT NULL,
	"data" jsonb NOT NULL,
	"version" integer NOT NULL,
	"bytes" integer NOT NULL,
	"created_by" text NOT NULL,
	"updated_by" text NOT NULL,
	"created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "page_documents_pkey" PRIMARY KEY("diorama_id","path")
);
--> statement-breakpoint
CREATE TABLE "pending_consents" (
	"id_hash" text PRIMARY KEY,
	"session_id_hash" text NOT NULL,
	"user_id" uuid NOT NULL,
	"org_id" uuid NOT NULL,
	"issuer" text NOT NULL,
	"subject" text NOT NULL,
	"signed_in_at" timestamp with time zone NOT NULL,
	"client_id" text NOT NULL,
	"redirect_uri" text NOT NULL,
	"code_challenge" text NOT NULL,
	"state" text,
	"resource" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "person_searches" (
	"user_id" uuid PRIMARY KEY,
	"window_start" timestamp with time zone DEFAULT now() NOT NULL,
	"count" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stored_files" (
	"diorama_id" uuid,
	"sha256" text,
	"org_id" uuid NOT NULL,
	"size" integer NOT NULL,
	"reserved_at" timestamp with time zone DEFAULT now(),
	"deletion_lease_id" uuid,
	"deletion_lease_expires_at" timestamp with time zone,
	CONSTRAINT "stored_files_pkey" PRIMARY KEY("diorama_id","sha256")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"email" text,
	"email_verified" boolean DEFAULT false NOT NULL,
	"name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "version_files" (
	"version_id" uuid,
	"path" text,
	"sha256" text NOT NULL,
	"size" integer NOT NULL,
	"content_type" text NOT NULL,
	CONSTRAINT "version_files_pkey" PRIMARY KEY("version_id","path")
);
--> statement-breakpoint
CREATE INDEX "access_tokens_grant_id_index" ON "access_tokens" ("grant_id");--> statement-breakpoint
CREATE INDEX "access_tokens_expires_at_index" ON "access_tokens" ("expires_at");--> statement-breakpoint
CREATE INDEX "accounts_user_id_index" ON "accounts" ("user_id");--> statement-breakpoint
CREATE INDEX "browser_sessions_user_id_index" ON "browser_sessions" ("user_id");--> statement-breakpoint
CREATE INDEX "browser_sessions_issuer_subject_index" ON "browser_sessions" ("issuer","subject");--> statement-breakpoint
CREATE INDEX "browser_sessions_expires_at_index" ON "browser_sessions" ("expires_at");--> statement-breakpoint
CREATE INDEX "comments_diorama_id_created_at_index" ON "comments" ("diorama_id","created_at");--> statement-breakpoint
CREATE INDEX "comments_version_id_index" ON "comments" ("version_id");--> statement-breakpoint
CREATE INDEX "comments_thread_id_index" ON "comments" ("thread_id");--> statement-breakpoint
CREATE INDEX "comments_author_id_created_at_index" ON "comments" ("author_id","created_at");--> statement-breakpoint
CREATE INDEX "content_bootstraps_expires_at_index" ON "content_bootstraps" ("expires_at");--> statement-breakpoint
CREATE INDEX "content_bootstraps_session_id_hash_index" ON "content_bootstraps" ("session_id_hash");--> statement-breakpoint
CREATE INDEX "content_bootstraps_version_id_index" ON "content_bootstraps" ("version_id");--> statement-breakpoint
CREATE INDEX "content_bootstraps_grant_id_index" ON "content_bootstraps" ("grant_id");--> statement-breakpoint
CREATE INDEX "diorama_access_user_id_org_id_diorama_id_index" ON "diorama_access" ("user_id","org_id","diorama_id");--> statement-breakpoint
CREATE INDEX "diorama_access_everyone_index" ON "diorama_access" ("org_id","diorama_id") WHERE "subject" = 'everyone';--> statement-breakpoint
CREATE INDEX "diorama_files_to_delete_requested_at_index" ON "diorama_files_to_delete" ("requested_at");--> statement-breakpoint
CREATE INDEX "diorama_pins_user_id_pinned_at_index" ON "diorama_pins" ("user_id","pinned_at");--> statement-breakpoint
CREATE INDEX "diorama_pins_diorama_id_index" ON "diorama_pins" ("diorama_id");--> statement-breakpoint
CREATE INDEX "dioramas_org_id_index" ON "dioramas" ("org_id");--> statement-breakpoint
CREATE INDEX "dioramas_org_listed_index" ON "dioramas" ("org_id","updated_at","id") WHERE "archived_at" is null and "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "dioramas_listed_index" ON "dioramas" ("owner_id","updated_at","id") WHERE "archived_at" is null and "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "dioramas_archived_index" ON "dioramas" ("owner_id","updated_at","id") WHERE "archived_at" is not null and "deleted_at" is null;--> statement-breakpoint
CREATE INDEX "dioramas_deleted_index" ON "dioramas" ("owner_id","deleted_at","id") WHERE ("deleted_at" is not null);--> statement-breakpoint
CREATE INDEX "download_tokens_version_id_index" ON "download_tokens" ("version_id");--> statement-breakpoint
CREATE INDEX "download_tokens_grant_id_index" ON "download_tokens" ("grant_id");--> statement-breakpoint
CREATE INDEX "download_tokens_expires_at_index" ON "download_tokens" ("expires_at");--> statement-breakpoint
CREATE INDEX "drafts_expires_at_index" ON "drafts" ("expires_at");--> statement-breakpoint
CREATE INDEX "drafts_grant_id_index" ON "drafts" ("grant_id");--> statement-breakpoint
CREATE INDEX "drafts_base_version_id_index" ON "drafts" ("base_version_id");--> statement-breakpoint
CREATE INDEX "drafts_diorama_id_index" ON "drafts" ("diorama_id");--> statement-breakpoint
CREATE INDEX "event_subscriptions_user_id_org_id_index" ON "event_subscriptions" ("user_id","org_id");--> statement-breakpoint
CREATE INDEX "event_subscriptions_diorama_id_index" ON "event_subscriptions" ("diorama_id");--> statement-breakpoint
CREATE INDEX "event_subscriptions_grant_id_index" ON "event_subscriptions" ("grant_id");--> statement-breakpoint
CREATE INDEX "event_subscriptions_expires_at_index" ON "event_subscriptions" ("expires_at");--> statement-breakpoint
CREATE INDEX "event_subscriptions_next_attempt_at_index" ON "event_subscriptions" ("next_attempt_at") WHERE ("suspended_at" is null);--> statement-breakpoint
CREATE INDEX "grants_user_id_created_at_index" ON "grants" ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "grants_issuer_subject_index" ON "grants" ("issuer","subject");--> statement-breakpoint
CREATE INDEX "grants_expires_at_index" ON "grants" ("expires_at");--> statement-breakpoint
CREATE INDEX "memberships_org_id_index" ON "memberships" ("org_id");--> statement-breakpoint
CREATE INDEX "page_documents_diorama_id_collection_path_index" ON "page_documents" ("diorama_id","collection","path");--> statement-breakpoint
CREATE INDEX "pending_consents_user_id_index" ON "pending_consents" ("user_id");--> statement-breakpoint
CREATE INDEX "pending_consents_session_id_hash_index" ON "pending_consents" ("session_id_hash");--> statement-breakpoint
CREATE INDEX "stored_files_org_id_index" ON "stored_files" ("org_id");--> statement-breakpoint
CREATE INDEX "stored_files_reserved_at_index" ON "stored_files" ("reserved_at") WHERE ("reserved_at" is not null);--> statement-breakpoint
CREATE INDEX "users_lower_email_index" ON "users" (lower("email"));--> statement-breakpoint
ALTER TABLE "access_tokens" ADD CONSTRAINT "access_tokens_grant_id_grants_id_fkey" FOREIGN KEY ("grant_id") REFERENCES "grants"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "authorization_codes" ADD CONSTRAINT "authorization_codes_AKqMRE9rCDAY_fkey" FOREIGN KEY ("user_id","org_id") REFERENCES "memberships"("user_id","org_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "authorization_codes" ADD CONSTRAINT "authorization_codes_issuer_subject_accounts_issuer_subject_fkey" FOREIGN KEY ("issuer","subject") REFERENCES "accounts"("issuer","subject") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "browser_sessions" ADD CONSTRAINT "browser_sessions_user_id_org_id_memberships_user_id_org_id_fkey" FOREIGN KEY ("user_id","org_id") REFERENCES "memberships"("user_id","org_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "browser_sessions" ADD CONSTRAINT "browser_sessions_issuer_subject_accounts_issuer_subject_fkey" FOREIGN KEY ("issuer","subject") REFERENCES "accounts"("issuer","subject") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "comment_feeds" ADD CONSTRAINT "comment_feeds_diorama_id_dioramas_id_fkey" FOREIGN KEY ("diorama_id") REFERENCES "dioramas"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_diorama_id_dioramas_id_fkey" FOREIGN KEY ("diorama_id") REFERENCES "dioramas"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_thread_id_comments_id_fkey" FOREIGN KEY ("thread_id") REFERENCES "comments"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_author_id_users_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_resolved_by_users_id_fkey" FOREIGN KEY ("resolved_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_diorama_id_version_id_fkey" FOREIGN KEY ("diorama_id","version_id") REFERENCES "diorama_versions"("diorama_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "content_bootstraps" ADD CONSTRAINT "content_bootstraps_gEiaLsVhIlKD_fkey" FOREIGN KEY ("session_id_hash") REFERENCES "browser_sessions"("id_hash") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "content_bootstraps" ADD CONSTRAINT "content_bootstraps_grant_id_grants_id_fkey" FOREIGN KEY ("grant_id") REFERENCES "grants"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "content_bootstraps" ADD CONSTRAINT "content_bootstraps_Ba7e9edpBnRP_fkey" FOREIGN KEY ("user_id","org_id") REFERENCES "memberships"("user_id","org_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "content_bootstraps" ADD CONSTRAINT "content_bootstraps_diorama_id_version_id_fkey" FOREIGN KEY ("diorama_id","version_id") REFERENCES "diorama_versions"("diorama_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "diorama_access" ADD CONSTRAINT "diorama_access_granted_by_users_id_fkey" FOREIGN KEY ("granted_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "diorama_access" ADD CONSTRAINT "diorama_access_diorama_id_org_id_dioramas_id_org_id_fkey" FOREIGN KEY ("diorama_id","org_id") REFERENCES "dioramas"("id","org_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "diorama_access" ADD CONSTRAINT "diorama_access_user_id_org_id_memberships_user_id_org_id_fkey" FOREIGN KEY ("user_id","org_id") REFERENCES "memberships"("user_id","org_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "diorama_contributors" ADD CONSTRAINT "diorama_contributors_diorama_id_dioramas_id_fkey" FOREIGN KEY ("diorama_id") REFERENCES "dioramas"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "diorama_contributors" ADD CONSTRAINT "diorama_contributors_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "diorama_files_to_delete" ADD CONSTRAINT "diorama_files_to_delete_org_id_orgs_id_fkey" FOREIGN KEY ("org_id") REFERENCES "orgs"("id");--> statement-breakpoint
ALTER TABLE "diorama_pins" ADD CONSTRAINT "diorama_pins_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "diorama_pins" ADD CONSTRAINT "diorama_pins_diorama_id_dioramas_id_fkey" FOREIGN KEY ("diorama_id") REFERENCES "dioramas"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "diorama_versions" ADD CONSTRAINT "diorama_versions_diorama_id_dioramas_id_fkey" FOREIGN KEY ("diorama_id") REFERENCES "dioramas"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "diorama_versions" ADD CONSTRAINT "diorama_versions_created_by_users_id_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id");--> statement-breakpoint
ALTER TABLE "dioramas" ADD CONSTRAINT "dioramas_org_id_orgs_id_fkey" FOREIGN KEY ("org_id") REFERENCES "orgs"("id");--> statement-breakpoint
ALTER TABLE "dioramas" ADD CONSTRAINT "dioramas_owner_id_users_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id");--> statement-breakpoint
ALTER TABLE "download_tokens" ADD CONSTRAINT "download_tokens_grant_id_grants_id_fkey" FOREIGN KEY ("grant_id") REFERENCES "grants"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "download_tokens" ADD CONSTRAINT "download_tokens_diorama_id_dioramas_id_fkey" FOREIGN KEY ("diorama_id") REFERENCES "dioramas"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "download_tokens" ADD CONSTRAINT "download_tokens_user_id_org_id_memberships_user_id_org_id_fkey" FOREIGN KEY ("user_id","org_id") REFERENCES "memberships"("user_id","org_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "download_tokens" ADD CONSTRAINT "download_tokens_diorama_id_version_id_fkey" FOREIGN KEY ("diorama_id","version_id") REFERENCES "diorama_versions"("diorama_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "draft_files" ADD CONSTRAINT "draft_files_draft_id_drafts_id_fkey" FOREIGN KEY ("draft_id") REFERENCES "drafts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "drafts" ADD CONSTRAINT "drafts_grant_id_grants_id_fkey" FOREIGN KEY ("grant_id") REFERENCES "grants"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "drafts" ADD CONSTRAINT "drafts_user_id_org_id_memberships_user_id_org_id_fkey" FOREIGN KEY ("user_id","org_id") REFERENCES "memberships"("user_id","org_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "drafts" ADD CONSTRAINT "drafts_diorama_id_base_version_id_fkey" FOREIGN KEY ("diorama_id","base_version_id") REFERENCES "diorama_versions"("diorama_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "event_subscriptions" ADD CONSTRAINT "event_subscriptions_grant_id_grants_id_fkey" FOREIGN KEY ("grant_id") REFERENCES "grants"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "event_subscriptions" ADD CONSTRAINT "event_subscriptions_diorama_id_dioramas_id_fkey" FOREIGN KEY ("diorama_id") REFERENCES "dioramas"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "event_subscriptions" ADD CONSTRAINT "event_subscriptions_2z9EIUXeXHpJ_fkey" FOREIGN KEY ("user_id","org_id") REFERENCES "memberships"("user_id","org_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "grants" ADD CONSTRAINT "grants_user_id_org_id_memberships_user_id_org_id_fkey" FOREIGN KEY ("user_id","org_id") REFERENCES "memberships"("user_id","org_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "grants" ADD CONSTRAINT "grants_issuer_subject_accounts_issuer_subject_fkey" FOREIGN KEY ("issuer","subject") REFERENCES "accounts"("issuer","subject") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "membership_groups" ADD CONSTRAINT "membership_groups_F068DaKRJLI9_fkey" FOREIGN KEY ("user_id","org_id") REFERENCES "memberships"("user_id","org_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_org_id_orgs_id_fkey" FOREIGN KEY ("org_id") REFERENCES "orgs"("id");--> statement-breakpoint
ALTER TABLE "page_data" ADD CONSTRAINT "page_data_diorama_id_dioramas_id_fkey" FOREIGN KEY ("diorama_id") REFERENCES "dioramas"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "page_data_writes" ADD CONSTRAINT "page_data_writes_diorama_id_page_data_diorama_id_fkey" FOREIGN KEY ("diorama_id") REFERENCES "page_data"("diorama_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "page_documents" ADD CONSTRAINT "page_documents_diorama_id_page_data_diorama_id_fkey" FOREIGN KEY ("diorama_id") REFERENCES "page_data"("diorama_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "pending_consents" ADD CONSTRAINT "pending_consents_session_id_hash_browser_sessions_id_hash_fkey" FOREIGN KEY ("session_id_hash") REFERENCES "browser_sessions"("id_hash") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "pending_consents" ADD CONSTRAINT "pending_consents_user_id_org_id_memberships_user_id_org_id_fkey" FOREIGN KEY ("user_id","org_id") REFERENCES "memberships"("user_id","org_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "pending_consents" ADD CONSTRAINT "pending_consents_issuer_subject_accounts_issuer_subject_fkey" FOREIGN KEY ("issuer","subject") REFERENCES "accounts"("issuer","subject") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "person_searches" ADD CONSTRAINT "person_searches_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_org_id_orgs_id_fkey" FOREIGN KEY ("org_id") REFERENCES "orgs"("id");--> statement-breakpoint
ALTER TABLE "version_files" ADD CONSTRAINT "version_files_version_id_diorama_versions_id_fkey" FOREIGN KEY ("version_id") REFERENCES "diorama_versions"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE VIEW "live_dioramas" AS (select "id", "org_id", "owner_id", "current_version_id", "created_at", "updated_at", "archived_at", "deleted_at" from "dioramas" where ("dioramas"."deleted_at" is null));--> statement-breakpoint
CREATE VIEW "live_drafts" AS (select "drafts"."id", "drafts"."user_id", "drafts"."org_id", "drafts"."diorama_id", "drafts"."base_version_id" from "drafts" inner join "grants" on (("grants"."id" = "drafts"."grant_id") and ("grants"."user_id" = "drafts"."user_id") and ("grants"."org_id" = "drafts"."org_id")) where (("drafts"."expires_at" > now()) and ("grants"."expires_at" > now())));--> statement-breakpoint
CREATE VIEW "org_members" AS (select "memberships"."user_id", "memberships"."org_id", "orgs"."slug", "memberships"."role", "users"."email", "users"."name", array(select "name" from "membership_groups" where (("membership_groups"."user_id" = "memberships"."user_id") and ("membership_groups"."org_id" = "memberships"."org_id")) order by "membership_groups"."name") as "groups" from "memberships" inner join "users" on "users"."id" = "memberships"."user_id" inner join "orgs" on "orgs"."id" = "memberships"."org_id");--> statement-breakpoint
-- The content server's privileges. Roles are cluster-wide, so it may already exist; deployments
-- give the content server a login role that is a member of it. A migrating user that can't
-- create roles skips this with a warning rather than blocking the app server's migrations.
-- It reads live dioramas only, so no query of its own can serve a deleted one.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'diorama_content') THEN
    IF NOT (SELECT rolcreaterole OR rolsuper FROM pg_roles WHERE rolname = current_user) THEN
      RAISE WARNING 'Role diorama_content is missing and % cannot create it: create it (NOLOGIN) and run this migration''s grants by hand for the content server', current_user;
      RETURN;
    END IF;
    CREATE ROLE diorama_content NOLOGIN;
  END IF;
  GRANT SELECT ON live_dioramas, diorama_versions, version_files, live_drafts, draft_files, download_tokens TO diorama_content;
  GRANT SELECT, DELETE ON content_bootstraps TO diorama_content;
  GRANT SELECT (id_hash, user_id, org_id, expires_at) ON browser_sessions TO diorama_content;
  GRANT SELECT (id, user_id, org_id, expires_at) ON grants TO diorama_content;
  GRANT SELECT (user_id, org_id) ON memberships TO diorama_content;
  GRANT SELECT (id, name) ON users TO diorama_content;
  GRANT SELECT (diorama_id, subject, user_id, role) ON diorama_access TO diorama_content;
  GRANT INSERT ON diorama_contributors TO diorama_content;
  GRANT SELECT, INSERT, UPDATE, DELETE ON page_data, page_documents, page_data_writes TO diorama_content;
END
$$;--> statement-breakpoint
-- Ending a membership deletes its entries. Saving a list that was read before that must conflict.
CREATE FUNCTION raise_access_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM FROM dioramas WHERE id IN (SELECT diorama_id FROM removed) ORDER BY id FOR NO KEY UPDATE;
  UPDATE dioramas SET access_version = access_version + 1 WHERE id IN (SELECT diorama_id FROM removed);
  RETURN NULL;
END
$$;--> statement-breakpoint
CREATE TRIGGER diorama_access_removed AFTER DELETE ON diorama_access
  REFERENCING OLD TABLE AS removed
  FOR EACH STATEMENT EXECUTE FUNCTION raise_access_version();
