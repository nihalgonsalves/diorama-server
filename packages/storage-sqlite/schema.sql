-- Generated from the migrations by dev/database-schemas.ts. Run pnpm codegen.

CREATE TABLE `access_tokens` (
	`token_hash` text PRIMARY KEY,
	`grant_id` text NOT NULL,
	`issued_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	`expires_at` integer NOT NULL,
	CONSTRAINT `fk_access_tokens_grant_id_grants_id_fk` FOREIGN KEY (`grant_id`) REFERENCES `grants`(`id`) ON DELETE CASCADE
);

CREATE INDEX `access_tokens_expires_at_index` ON `access_tokens` (`expires_at`);

CREATE INDEX `access_tokens_grant_id_index` ON `access_tokens` (`grant_id`);

CREATE TABLE `account_deletions` (
	`user_id` text PRIMARY KEY,
	`requested_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	`last_run_at` integer,
	CONSTRAINT `fk_account_deletions_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE
);

CREATE TABLE `accounts` (
	`issuer` text NOT NULL,
	`subject` text NOT NULL,
	`user_id` text NOT NULL,
	`created_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	`last_signed_in_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	`access_ended_at` integer,
	`sealed_refresh_token` text,
	`provider_confirmed_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	`provider_inconclusive_at` integer,
	`provider_check_failed_at` integer,
	`provider_check_lease_expires_at` integer,
	CONSTRAINT `accounts_pk` PRIMARY KEY(`issuer`, `subject`),
	CONSTRAINT `fk_accounts_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE
);

CREATE INDEX `accounts_user_id_index` ON `accounts` (`user_id`);

CREATE TABLE `authorization_codes` (
	`code_hash` text PRIMARY KEY,
	`user_id` text NOT NULL,
	`org_id` text NOT NULL,
	`issuer` text NOT NULL,
	`subject` text NOT NULL,
	`signed_in_at` integer NOT NULL,
	`client_id` text NOT NULL,
	`redirect_uri` text NOT NULL,
	`code_challenge` text NOT NULL,
	`state` text,
	`resource` text NOT NULL,
	`expires_at` integer NOT NULL, `shares_from_chat` integer DEFAULT false NOT NULL, `sends_feedback` integer DEFAULT true NOT NULL,
	CONSTRAINT `fk_authorization_codes_user_id_org_id_memberships_user_id_org_id_fk` FOREIGN KEY (`user_id`,`org_id`) REFERENCES `memberships`(`user_id`,`org_id`) ON DELETE CASCADE,
	CONSTRAINT `fk_authorization_codes_issuer_subject_accounts_issuer_subject_fk` FOREIGN KEY (`issuer`,`subject`) REFERENCES `accounts`(`issuer`,`subject`) ON DELETE CASCADE
);

CREATE INDEX `authorization_codes_issuer_subject_index` ON `authorization_codes` (`issuer`,`subject`);

CREATE INDEX `authorization_codes_user_id_org_id_index` ON `authorization_codes` (`user_id`,`org_id`);

CREATE TABLE `browser_sessions` (
	`id_hash` text PRIMARY KEY,
	`public_id` text NOT NULL UNIQUE,
	`browser` text,
	`user_id` text NOT NULL,
	`org_id` text NOT NULL,
	`issuer` text NOT NULL,
	`subject` text NOT NULL,
	`signed_in_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	CONSTRAINT `fk_browser_sessions_user_id_org_id_memberships_user_id_org_id_fk` FOREIGN KEY (`user_id`,`org_id`) REFERENCES `memberships`(`user_id`,`org_id`) ON DELETE CASCADE,
	CONSTRAINT `fk_browser_sessions_issuer_subject_accounts_issuer_subject_fk` FOREIGN KEY (`issuer`,`subject`) REFERENCES `accounts`(`issuer`,`subject`) ON DELETE CASCADE
);

CREATE INDEX `browser_sessions_expires_at_index` ON `browser_sessions` (`expires_at`);

CREATE INDEX `browser_sessions_issuer_subject_index` ON `browser_sessions` (`issuer`,`subject`);

CREATE INDEX `browser_sessions_user_id_index` ON `browser_sessions` (`user_id`);

CREATE TABLE `changes` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	"subject_id" text NOT NULL,
	`topic` text NOT NULL,
	`change` text NOT NULL
);

CREATE TRIGGER `changes_kept` BEFORE INSERT ON `changes`
WHEN EXISTS (SELECT 1 FROM `changes` WHERE `id` = NEW.`id`)
BEGIN
  SELECT RAISE(ABORT, 'changes are never replaced');
END;

CREATE TRIGGER `changes_numbered` AFTER INSERT ON `changes`
WHEN NEW.`id` <> coalesce((SELECT max(`id`) FROM `changes` WHERE `id` <> NEW.`id`), 0) + 1
BEGIN
  SELECT RAISE(ABORT, 'changes are numbered in order');
END;

CREATE TRIGGER `changes_pruned` AFTER INSERT ON `changes`
BEGIN
  DELETE FROM `changes` WHERE `id` <= NEW.`id` - 10000;
END;

CREATE TABLE `comment_feeds` (
	`diorama_id` text PRIMARY KEY,
	`seq` integer NOT NULL,
	CONSTRAINT `fk_comment_feeds_diorama_id_dioramas_id_fk` FOREIGN KEY (`diorama_id`) REFERENCES `dioramas`(`id`) ON DELETE CASCADE
);

CREATE TABLE "comments" (
	`id` text PRIMARY KEY,
	`diorama_id` text NOT NULL,
	`version_id` text NOT NULL,
	`thread_id` text,
	`author_id` text,
	`agent` text,
	`agent_grant_id` text,
	`via_app` text,
	`seq` integer NOT NULL,
	`body` text,
	`anchor` text,
	`created_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	`resolved_at` integer,
	`resolved_by` text,
	CONSTRAINT `fk_comments_diorama_id_dioramas_id_fk` FOREIGN KEY (`diorama_id`) REFERENCES `dioramas`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_comments_diorama_id_version_id_diorama_versions_diorama_id_id_fk` FOREIGN KEY (`diorama_id`,`version_id`) REFERENCES `diorama_versions`(`diorama_id`,`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_comments_thread_id_comments_id_fk` FOREIGN KEY (`thread_id`) REFERENCES "comments"(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_comments_author_id_users_id_fk` FOREIGN KEY (`author_id`) REFERENCES `users`(`id`),
	CONSTRAINT `fk_comments_resolved_by_users_id_fk` FOREIGN KEY (`resolved_by`) REFERENCES `users`(`id`) ON DELETE SET NULL,
	CONSTRAINT `comments_diorama_id_seq_unique` UNIQUE(`diorama_id`,`seq`),
	CONSTRAINT "comments_deleted" CHECK(("author_id" is null) = ("body" is null) and ("author_id" is not null or "thread_id" is null))
);

CREATE INDEX `comments_author_id_created_at_index` ON `comments` (`author_id`,`created_at`);

CREATE INDEX `comments_diorama_id_created_at_index` ON `comments` (`diorama_id`,`created_at`);

CREATE INDEX `comments_resolved_by_index` ON `comments` (`resolved_by`);

CREATE INDEX `comments_thread_id_index` ON `comments` (`thread_id`);

CREATE INDEX `comments_version_id_index` ON `comments` (`version_id`);

CREATE TABLE `content_bootstraps` (
	`token_hash` text PRIMARY KEY,
	`user_id` text NOT NULL,
	`org_id` text NOT NULL,
	`session_id_hash` text,
	`grant_id` text,
	`frame_ancestors` text NOT NULL,
	`diorama_id` text NOT NULL,
	`version_id` text,
	`draft_id` text,
	`binding_hash` text,
	`expires_at` integer NOT NULL,
	CONSTRAINT `fk_content_bootstraps_session_id_hash_browser_sessions_id_hash_fk` FOREIGN KEY (`session_id_hash`) REFERENCES `browser_sessions`(`id_hash`) ON DELETE CASCADE,
	CONSTRAINT `fk_content_bootstraps_grant_id_grants_id_fk` FOREIGN KEY (`grant_id`) REFERENCES `grants`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_content_bootstraps_user_id_org_id_memberships_user_id_org_id_fk` FOREIGN KEY (`user_id`,`org_id`) REFERENCES `memberships`(`user_id`,`org_id`) ON DELETE CASCADE,
	CONSTRAINT `fk_content_bootstraps_diorama_id_version_id_diorama_versions_diorama_id_id_fk` FOREIGN KEY (`diorama_id`,`version_id`) REFERENCES `diorama_versions`(`diorama_id`,`id`) ON DELETE CASCADE,
	CONSTRAINT "content_bootstraps_one_page" CHECK(("version_id" is null) <> ("draft_id" is null)),
	CONSTRAINT "content_bootstraps_unframed_drafts" CHECK("draft_id" is null or json_array_length("frame_ancestors") = 0),
	CONSTRAINT "content_bootstraps_one_holder" CHECK(("session_id_hash" is null) <> ("grant_id" is null)),
	CONSTRAINT "content_bootstraps_unbound_links" CHECK("binding_hash" is not null or ("grant_id" is not null and json_array_length("frame_ancestors") = 0))
);

CREATE INDEX `content_bootstraps_expires_at_index` ON `content_bootstraps` (`expires_at`);

CREATE INDEX `content_bootstraps_grant_id_index` ON `content_bootstraps` (`grant_id`);

CREATE INDEX `content_bootstraps_session_id_hash_index` ON `content_bootstraps` (`session_id_hash`);

CREATE INDEX `content_bootstraps_user_id_org_id_index` ON `content_bootstraps` (`user_id`,`org_id`);

CREATE INDEX `content_bootstraps_version_id_index` ON `content_bootstraps` (`version_id`);

CREATE TABLE `diorama_access` (
	`diorama_id` text NOT NULL,
	`org_id` text NOT NULL,
	`subject` text NOT NULL,
	`user_id` text,
	`role` text NOT NULL,
	`granted_by` text,
	`granted_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	CONSTRAINT `fk_diorama_access_granted_by_users_id_fk` FOREIGN KEY (`granted_by`) REFERENCES `users`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_diorama_access_diorama_id_org_id_dioramas_id_org_id_fk` FOREIGN KEY (`diorama_id`,`org_id`) REFERENCES `dioramas`(`id`,`org_id`) ON DELETE CASCADE,
	CONSTRAINT `fk_diorama_access_user_id_org_id_memberships_user_id_org_id_fk` FOREIGN KEY (`user_id`,`org_id`) REFERENCES `memberships`(`user_id`,`org_id`) ON DELETE CASCADE,
	CONSTRAINT "diorama_access_role" CHECK("role" in ('viewer', 'commenter', 'editor')),
	CONSTRAINT "diorama_access_subject" CHECK(case "subject" when 'person' then "user_id" is not null when 'everyone' then "user_id" is null else false end)
);

CREATE INDEX `diorama_access_everyone_index` ON `diorama_access` (`org_id`,`diorama_id`) WHERE "diorama_access"."subject" = 'everyone';

CREATE INDEX `diorama_access_granted_by_index` ON `diorama_access` (`granted_by`);

CREATE UNIQUE INDEX `diorama_access_subject_unique` ON `diorama_access` (`diorama_id`,`subject`,coalesce("user_id", ''));

CREATE INDEX `diorama_access_user_id_org_id_diorama_id_index` ON `diorama_access` (`user_id`,`org_id`,`diorama_id`);

CREATE TRIGGER `diorama_access_removed` AFTER DELETE ON `diorama_access`
BEGIN
  UPDATE `dioramas` SET `access_version` = `access_version` + 1 WHERE `id` = OLD.`diorama_id`;
END;

CREATE TABLE `diorama_contributors` (
	`diorama_id` text NOT NULL,
	`user_id` text,
	`kind` text NOT NULL,
	CONSTRAINT `fk_diorama_contributors_diorama_id_dioramas_id_fk` FOREIGN KEY (`diorama_id`) REFERENCES `dioramas`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_diorama_contributors_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE SET NULL,
	CONSTRAINT `diorama_contributors_diorama_id_user_id_kind_unique` UNIQUE(`diorama_id`,`user_id`,`kind`)
);

CREATE INDEX `diorama_contributors_user_id_index` ON `diorama_contributors` (`user_id`);

CREATE TABLE `diorama_files_to_delete` (
	`diorama_id` text PRIMARY KEY,
	`org_id` text NOT NULL,
	`requested_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	CONSTRAINT `fk_diorama_files_to_delete_org_id_orgs_id_fk` FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`)
);

CREATE INDEX `diorama_files_to_delete_org_id_index` ON `diorama_files_to_delete` (`org_id`);

CREATE INDEX `diorama_files_to_delete_requested_at_index` ON `diorama_files_to_delete` (`requested_at`);

CREATE TABLE `diorama_pins` (
	`user_id` text NOT NULL,
	`diorama_id` text NOT NULL,
	`pinned_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	CONSTRAINT `diorama_pins_pk` PRIMARY KEY(`user_id`, `diorama_id`),
	CONSTRAINT `fk_diorama_pins_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_diorama_pins_diorama_id_dioramas_id_fk` FOREIGN KEY (`diorama_id`) REFERENCES `dioramas`(`id`) ON DELETE CASCADE
);

CREATE INDEX `diorama_pins_diorama_id_index` ON `diorama_pins` (`diorama_id`);

CREATE INDEX `diorama_pins_user_id_pinned_at_index` ON `diorama_pins` (`user_id`,`pinned_at`);

CREATE TABLE `diorama_versions` (
	`id` text PRIMARY KEY,
	`diorama_id` text NOT NULL,
	`number` integer NOT NULL,
	`title` text,
	`description` text,
	`search_text` text NOT NULL,
	`thumbnail_path` text,
	`data_rules` text DEFAULT '[]' NOT NULL,
	`created_by` text,
	`created_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	CONSTRAINT `fk_diorama_versions_diorama_id_dioramas_id_fk` FOREIGN KEY (`diorama_id`) REFERENCES `dioramas`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_diorama_versions_created_by_users_id_fk` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE SET NULL,
	CONSTRAINT `diorama_versions_diorama_id_number_unique` UNIQUE(`diorama_id`,`number`),
	CONSTRAINT `diorama_versions_diorama_id_id_unique` UNIQUE(`diorama_id`,`id`)
);

CREATE INDEX `diorama_versions_created_by_index` ON `diorama_versions` (`created_by`);

CREATE TABLE `dioramas` (
	`id` text PRIMARY KEY,
	`org_id` text NOT NULL,
	`owner_id` text,
	`space_id` text,
	`current_version_id` text NOT NULL,
	`access_version` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	`archived_at` integer,
	`deleted_at` integer,
	CONSTRAINT `fk_dioramas_org_id_orgs_id_fk` FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`),
	CONSTRAINT `fk_dioramas_owner_id_users_id_fk` FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`),
	CONSTRAINT `fk_dioramas_space_id_org_id_spaces_id_org_id_fk` FOREIGN KEY (`space_id`,`org_id`) REFERENCES `spaces`(`id`,`org_id`),
	CONSTRAINT `dioramas_id_org_id_unique` UNIQUE(`id`,`org_id`),
	CONSTRAINT "dioramas_one_owner" CHECK(("owner_id" is null) <> ("space_id" is null))
);

CREATE INDEX `dioramas_archived_index` ON `dioramas` (`owner_id`,`updated_at`,`id`) WHERE "dioramas"."archived_at" is not null and "dioramas"."deleted_at" is null;

CREATE INDEX `dioramas_deleted_index` ON `dioramas` (`owner_id`,`deleted_at`,`id`) WHERE ("dioramas"."deleted_at" is not null);

CREATE INDEX `dioramas_listed_index` ON `dioramas` (`owner_id`,`updated_at`,`id`) WHERE "dioramas"."archived_at" is null and "dioramas"."deleted_at" is null;

CREATE INDEX `dioramas_org_id_index` ON `dioramas` (`org_id`);

CREATE INDEX `dioramas_org_listed_index` ON `dioramas` (`org_id`,`updated_at`,`id`) WHERE "dioramas"."archived_at" is null and "dioramas"."deleted_at" is null;

CREATE INDEX `dioramas_owner_id_index` ON `dioramas` (`owner_id`);

CREATE INDEX `dioramas_space_archived_index` ON `dioramas` (`space_id`,`updated_at`,`id`) WHERE "dioramas"."archived_at" is not null and "dioramas"."deleted_at" is null;

CREATE INDEX `dioramas_space_deleted_index` ON `dioramas` (`space_id`,`deleted_at`,`id`) WHERE ("dioramas"."deleted_at" is not null);

CREATE INDEX `dioramas_space_id_index` ON `dioramas` (`space_id`);

CREATE INDEX `dioramas_space_listed_index` ON `dioramas` (`space_id`,`updated_at`,`id`) WHERE "dioramas"."archived_at" is null and "dioramas"."deleted_at" is null;

CREATE TABLE `download_tokens` (
	`token_hash` text PRIMARY KEY,
	`user_id` text NOT NULL,
	`org_id` text NOT NULL,
	`grant_id` text NOT NULL,
	`diorama_id` text NOT NULL,
	`version_id` text NOT NULL,
	`expires_at` integer NOT NULL,
	CONSTRAINT `fk_download_tokens_grant_id_grants_id_fk` FOREIGN KEY (`grant_id`) REFERENCES `grants`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_download_tokens_diorama_id_dioramas_id_fk` FOREIGN KEY (`diorama_id`) REFERENCES `dioramas`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_download_tokens_user_id_org_id_memberships_user_id_org_id_fk` FOREIGN KEY (`user_id`,`org_id`) REFERENCES `memberships`(`user_id`,`org_id`) ON DELETE CASCADE,
	CONSTRAINT `fk_download_tokens_diorama_id_version_id_diorama_versions_diorama_id_id_fk` FOREIGN KEY (`diorama_id`,`version_id`) REFERENCES `diorama_versions`(`diorama_id`,`id`) ON DELETE CASCADE
);

CREATE INDEX `download_tokens_diorama_id_index` ON `download_tokens` (`diorama_id`);

CREATE INDEX `download_tokens_expires_at_index` ON `download_tokens` (`expires_at`);

CREATE INDEX `download_tokens_grant_id_index` ON `download_tokens` (`grant_id`);

CREATE INDEX `download_tokens_user_id_org_id_index` ON `download_tokens` (`user_id`,`org_id`);

CREATE INDEX `download_tokens_version_id_index` ON `download_tokens` (`version_id`);

CREATE TABLE `draft_files` (
	`draft_id` text NOT NULL,
	`path` text NOT NULL,
	`sha256` text NOT NULL,
	`size` integer NOT NULL,
	`content_type` text NOT NULL,
	CONSTRAINT `draft_files_pk` PRIMARY KEY(`draft_id`, `path`),
	CONSTRAINT `fk_draft_files_draft_id_drafts_id_fk` FOREIGN KEY (`draft_id`) REFERENCES `drafts`(`id`) ON DELETE CASCADE
);

CREATE TABLE `drafts` (
	`id` text PRIMARY KEY,
	`token_hash` text NOT NULL UNIQUE,
	`token_expires_at` integer NOT NULL,
	`user_id` text NOT NULL,
	`org_id` text NOT NULL,
	`grant_id` text NOT NULL,
	`diorama_id` text NOT NULL,
	`base_version_id` text,
	`revision` integer DEFAULT 0 NOT NULL,
	`expires_at` integer NOT NULL,
	CONSTRAINT `fk_drafts_grant_id_grants_id_fk` FOREIGN KEY (`grant_id`) REFERENCES `grants`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_drafts_user_id_org_id_memberships_user_id_org_id_fk` FOREIGN KEY (`user_id`,`org_id`) REFERENCES `memberships`(`user_id`,`org_id`) ON DELETE CASCADE,
	CONSTRAINT `fk_drafts_diorama_id_base_version_id_diorama_versions_diorama_id_id_fk` FOREIGN KEY (`diorama_id`,`base_version_id`) REFERENCES `diorama_versions`(`diorama_id`,`id`) ON DELETE CASCADE
);

CREATE INDEX `drafts_base_version_id_index` ON `drafts` (`base_version_id`);

CREATE INDEX `drafts_diorama_id_index` ON `drafts` (`diorama_id`);

CREATE INDEX `drafts_expires_at_index` ON `drafts` (`expires_at`);

CREATE INDEX `drafts_grant_id_index` ON `drafts` (`grant_id`);

CREATE INDEX `drafts_user_id_org_id_index` ON `drafts` (`user_id`,`org_id`);

CREATE TABLE `email_counts` (
	`counts` text NOT NULL,
	`subject` text NOT NULL,
	`window_start` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	`count` integer NOT NULL,
	CONSTRAINT `email_counts_pk` PRIMARY KEY(`counts`, `subject`)
);

CREATE TABLE `email_opt_outs` (
	`folded_email` text PRIMARY KEY,
	`opted_out_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL
);

CREATE TABLE `event_subscriptions` (
	`id` text PRIMARY KEY,
	`user_id` text NOT NULL,
	`org_id` text NOT NULL,
	`grant_id` text NOT NULL,
	`diorama_id` text NOT NULL,
	`url` text NOT NULL,
	`sealed_secret` text NOT NULL,
	`expires_at` integer NOT NULL,
	`cursor` integer NOT NULL,
	`message_salt` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`next_attempt_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	`lease_id` text,
	`lease_expires_at` integer,
	`suspended_at` integer,
	`failed_since` integer,
	`last_error` text,
	`last_delivery_at` integer,
	CONSTRAINT `fk_event_subscriptions_grant_id_grants_id_fk` FOREIGN KEY (`grant_id`) REFERENCES `grants`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_event_subscriptions_diorama_id_dioramas_id_fk` FOREIGN KEY (`diorama_id`) REFERENCES `dioramas`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_event_subscriptions_user_id_org_id_memberships_user_id_org_id_fk` FOREIGN KEY (`user_id`,`org_id`) REFERENCES `memberships`(`user_id`,`org_id`) ON DELETE CASCADE
);

CREATE INDEX `event_subscriptions_diorama_id_index` ON `event_subscriptions` (`diorama_id`);

CREATE INDEX `event_subscriptions_expires_at_index` ON `event_subscriptions` (`expires_at`);

CREATE INDEX `event_subscriptions_grant_id_index` ON `event_subscriptions` (`grant_id`);

CREATE INDEX `event_subscriptions_next_attempt_at_index` ON `event_subscriptions` (`next_attempt_at`) WHERE ("event_subscriptions"."suspended_at" is null);

CREATE INDEX `event_subscriptions_user_id_org_id_index` ON `event_subscriptions` (`user_id`,`org_id`);

CREATE TABLE `feedback_details` (
	`report_id` text PRIMARY KEY,
	`user_id` text NOT NULL,
	`details` text NOT NULL,
	`note` text,
	`user_agent` text,
	`expires_at` integer NOT NULL,
	CONSTRAINT `fk_feedback_details_report_id_feedback_reports_id_fk` FOREIGN KEY (`report_id`) REFERENCES `feedback_reports`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_feedback_details_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE
);

CREATE INDEX `feedback_details_expires_at_index` ON `feedback_details` (`expires_at`);

CREATE INDEX `feedback_details_user_id_index` ON `feedback_details` (`user_id`);

CREATE TABLE `feedback_reports` (
	`id` text PRIMARY KEY,
	`created_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	`server_version` text NOT NULL,
	`client_name` text,
	`client_version` text,
	`client_capabilities` text,
	`report` text NOT NULL
);

CREATE INDEX `feedback_reports_created_at_id_index` ON `feedback_reports` (`created_at`,`id`);

CREATE TABLE `grants` (
	`id` text PRIMARY KEY,
	`user_id` text NOT NULL,
	`org_id` text NOT NULL,
	`issuer` text NOT NULL,
	`subject` text NOT NULL,
	`signed_in_at` integer NOT NULL,
	`client_id` text NOT NULL,
	`resource` text NOT NULL,
	`connection_hash` text NOT NULL,
	`refresh_token_hash` text NOT NULL UNIQUE,
	`previous_refresh_token_hash` text,
	`rotated_at` integer,
	`created_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	`expires_at` integer NOT NULL, `shares_from_chat` integer DEFAULT false NOT NULL, `sends_feedback` integer DEFAULT true NOT NULL,
	CONSTRAINT `fk_grants_user_id_org_id_memberships_user_id_org_id_fk` FOREIGN KEY (`user_id`,`org_id`) REFERENCES `memberships`(`user_id`,`org_id`) ON DELETE CASCADE,
	CONSTRAINT `fk_grants_issuer_subject_accounts_issuer_subject_fk` FOREIGN KEY (`issuer`,`subject`) REFERENCES `accounts`(`issuer`,`subject`) ON DELETE CASCADE
);

CREATE UNIQUE INDEX `grants_connection_hash_index` ON `grants` (`connection_hash`);

CREATE INDEX `grants_expires_at_index` ON `grants` (`expires_at`);

CREATE INDEX `grants_issuer_subject_index` ON `grants` (`issuer`,`subject`);

CREATE INDEX `grants_user_id_created_at_index` ON `grants` (`user_id`,`created_at`);

CREATE TABLE `groups` (
	`id` text PRIMARY KEY,
	`org_id` text NOT NULL,
	`source` text NOT NULL,
	`name` text NOT NULL,
	CONSTRAINT `fk_groups_org_id_orgs_id_fk` FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON DELETE CASCADE,
	CONSTRAINT `groups_org_id_source_name_unique` UNIQUE(`org_id`,`source`,`name`),
	CONSTRAINT `groups_id_org_id_unique` UNIQUE(`id`,`org_id`),
	CONSTRAINT "groups_source" CHECK("source" in ('provider'))
);

CREATE TABLE `guards` (
	`holds` integer NOT NULL,
	CONSTRAINT "guard_holds" CHECK("holds" = 1)
);

CREATE TABLE `guest_access` (
	`diorama_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text NOT NULL,
	`invited_email` text,
	`granted_by` text,
	`granted_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	CONSTRAINT `guest_access_pk` PRIMARY KEY(`diorama_id`, `user_id`),
	CONSTRAINT `fk_guest_access_diorama_id_dioramas_id_fk` FOREIGN KEY (`diorama_id`) REFERENCES `dioramas`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_guest_access_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_guest_access_granted_by_users_id_fk` FOREIGN KEY (`granted_by`) REFERENCES `users`(`id`) ON DELETE SET NULL,
	CONSTRAINT "guest_access_role" CHECK("role" in ('viewer', 'commenter'))
);

CREATE INDEX `guest_access_granted_by_index` ON `guest_access` (`granted_by`);

CREATE INDEX `guest_access_user_id_diorama_id_index` ON `guest_access` (`user_id`,`diorama_id`);

CREATE TABLE `invitations` (
	`id` text PRIMARY KEY,
	`token_hash` text NOT NULL UNIQUE,
	`diorama_id` text NOT NULL,
	`email` text NOT NULL,
	`folded_email` text NOT NULL,
	`role` text NOT NULL,
	`invited_by` text NOT NULL,
	`sent_at` integer,
	`expires_at` integer NOT NULL,
	CONSTRAINT `fk_invitations_diorama_id_dioramas_id_fk` FOREIGN KEY (`diorama_id`) REFERENCES `dioramas`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_invitations_invited_by_users_id_fk` FOREIGN KEY (`invited_by`) REFERENCES `users`(`id`) ON DELETE CASCADE,
	CONSTRAINT "invitations_role" CHECK("role" in ('viewer', 'commenter'))
);

CREATE UNIQUE INDEX `invitations_diorama_id_folded_email_index` ON `invitations` (`diorama_id`,`folded_email`);

CREATE INDEX `invitations_expires_at_index` ON `invitations` (`expires_at`);

CREATE INDEX `invitations_invited_by_index` ON `invitations` (`invited_by`);

CREATE TABLE "membership_groups" (
	`user_id` text NOT NULL,
	`org_id` text NOT NULL,
	`group_id` text NOT NULL,
	CONSTRAINT `membership_groups_pk` PRIMARY KEY(`user_id`, `org_id`, `group_id`),
	CONSTRAINT `fk_membership_groups_user_id_org_id_memberships_user_id_org_id_fk` FOREIGN KEY (`user_id`,`org_id`) REFERENCES `memberships`(`user_id`,`org_id`) ON DELETE CASCADE,
	CONSTRAINT `fk_membership_groups_group_id_org_id_groups_id_org_id_fk` FOREIGN KEY (`group_id`,`org_id`) REFERENCES `groups`(`id`,`org_id`) ON DELETE CASCADE
);

CREATE INDEX `membership_groups_group_id_index` ON `membership_groups` (`group_id`);

CREATE TABLE `memberships` (
	`user_id` text NOT NULL,
	`org_id` text NOT NULL,
	`role` text NOT NULL,
	`created_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	CONSTRAINT `memberships_pk` PRIMARY KEY(`user_id`, `org_id`),
	CONSTRAINT `fk_memberships_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_memberships_org_id_orgs_id_fk` FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`)
);

CREATE INDEX `memberships_org_id_index` ON `memberships` (`org_id`);

CREATE TABLE `org_events` (
	`id` text PRIMARY KEY,
	`org_id` text NOT NULL,
	`actor_id` text,
	`created_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	`detail` text NOT NULL,
	CONSTRAINT `fk_org_events_org_id_orgs_id_fk` FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_org_events_actor_id_users_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON DELETE SET NULL
);

CREATE INDEX `org_events_actor_id_index` ON `org_events` (`actor_id`);

CREATE INDEX `org_events_org_id_created_at_id_index` ON `org_events` (`org_id`,`created_at`,`id`);

CREATE TABLE `org_publishes` (
	`org_id` text PRIMARY KEY,
	`window_start` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	`count` integer NOT NULL,
	CONSTRAINT `fk_org_publishes_org_id_orgs_id_fk` FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON DELETE CASCADE
);

CREATE TABLE `orgs` (
	`id` text PRIMARY KEY,
	`slug` text NOT NULL UNIQUE,
	`name` text NOT NULL,
	`created_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL
, `kind` text DEFAULT 'team' NOT NULL);

CREATE TABLE `orgs_to_delete` (
	`org_id` text PRIMARY KEY,
	CONSTRAINT `fk_orgs_to_delete_org_id_orgs_id_fk` FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON DELETE CASCADE
);

CREATE TABLE `page_data` (
	`diorama_id` text PRIMARY KEY,
	`seq` integer DEFAULT 0 NOT NULL,
	`documents` integer DEFAULT 0 NOT NULL,
	`bytes` integer DEFAULT 0 NOT NULL,
	CONSTRAINT `fk_page_data_diorama_id_dioramas_id_fk` FOREIGN KEY (`diorama_id`) REFERENCES `dioramas`(`id`) ON DELETE CASCADE
);

CREATE TABLE `page_data_writes` (
	`diorama_id` text NOT NULL,
	`seq` integer NOT NULL,
	`at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	`author_id` text NOT NULL,
	`writes` integer NOT NULL,
	CONSTRAINT `page_data_writes_pk` PRIMARY KEY(`diorama_id`, `seq`),
	CONSTRAINT `fk_page_data_writes_diorama_id_page_data_diorama_id_fk` FOREIGN KEY (`diorama_id`) REFERENCES `page_data`(`diorama_id`) ON DELETE CASCADE
);

CREATE TABLE `page_documents` (
	`diorama_id` text NOT NULL,
	`path` text NOT NULL,
	`collection` text NOT NULL,
	`data` text NOT NULL,
	`version` integer NOT NULL,
	`bytes` integer NOT NULL,
	`created_by` text NOT NULL,
	`updated_by` text NOT NULL,
	`created_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	CONSTRAINT `page_documents_pk` PRIMARY KEY(`diorama_id`, `path`),
	CONSTRAINT `fk_page_documents_diorama_id_page_data_diorama_id_fk` FOREIGN KEY (`diorama_id`) REFERENCES `page_data`(`diorama_id`) ON DELETE CASCADE
);

CREATE INDEX `page_documents_diorama_id_collection_path_index` ON `page_documents` (`diorama_id`,`collection`,`path`);

CREATE INDEX `page_documents_diorama_id_updated_by_bytes_index` ON `page_documents` (`diorama_id`,`updated_by`,`bytes`);

CREATE TABLE `pending_consents` (
	`id_hash` text PRIMARY KEY,
	`session_id_hash` text NOT NULL,
	`user_id` text NOT NULL,
	`org_id` text NOT NULL,
	`issuer` text NOT NULL,
	`subject` text NOT NULL,
	`signed_in_at` integer NOT NULL,
	`client_id` text NOT NULL,
	`redirect_uri` text NOT NULL,
	`code_challenge` text NOT NULL,
	`state` text,
	`resource` text NOT NULL,
	`expires_at` integer NOT NULL,
	CONSTRAINT `fk_pending_consents_session_id_hash_browser_sessions_id_hash_fk` FOREIGN KEY (`session_id_hash`) REFERENCES `browser_sessions`(`id_hash`) ON DELETE CASCADE,
	CONSTRAINT `fk_pending_consents_user_id_org_id_memberships_user_id_org_id_fk` FOREIGN KEY (`user_id`,`org_id`) REFERENCES `memberships`(`user_id`,`org_id`) ON DELETE CASCADE,
	CONSTRAINT `fk_pending_consents_issuer_subject_accounts_issuer_subject_fk` FOREIGN KEY (`issuer`,`subject`) REFERENCES `accounts`(`issuer`,`subject`) ON DELETE CASCADE
);

CREATE INDEX `pending_consents_issuer_subject_index` ON `pending_consents` (`issuer`,`subject`);

CREATE INDEX `pending_consents_session_id_hash_index` ON `pending_consents` (`session_id_hash`);

CREATE INDEX `pending_consents_user_id_index` ON `pending_consents` (`user_id`);

CREATE TABLE "sharing_proposals" (
	`id` text PRIMARY KEY,
	`diorama_id` text NOT NULL,
	`proposed_by` text NOT NULL,
	`grant_id` text NOT NULL,
	`additions` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`expires_at` integer NOT NULL,
	CONSTRAINT `fk_sharing_proposals_diorama_id_dioramas_id_fk` FOREIGN KEY (`diorama_id`) REFERENCES `dioramas`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_sharing_proposals_proposed_by_users_id_fk` FOREIGN KEY (`proposed_by`) REFERENCES `users`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_sharing_proposals_grant_id_grants_id_fk` FOREIGN KEY (`grant_id`) REFERENCES `grants`(`id`) ON DELETE CASCADE,
	CONSTRAINT "sharing_proposals_status" CHECK("status" in ('pending', 'approved', 'denied'))
);

CREATE INDEX `sharing_proposals_diorama_id_index` ON `sharing_proposals` (`diorama_id`);

CREATE INDEX `sharing_proposals_expires_at_index` ON `sharing_proposals` (`expires_at`);

CREATE INDEX `sharing_proposals_grant_id_index` ON `sharing_proposals` (`grant_id`);

CREATE INDEX `sharing_proposals_proposed_by_index` ON `sharing_proposals` (`proposed_by`);

CREATE TABLE `spaces` (
	`id` text PRIMARY KEY,
	`org_id` text NOT NULL,
	`name` text NOT NULL,
	`audience` text NOT NULL,
	`group_id` text,
	`created_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	CONSTRAINT `fk_spaces_org_id_orgs_id_fk` FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_spaces_group_id_org_id_groups_id_org_id_fk` FOREIGN KEY (`group_id`,`org_id`) REFERENCES `groups`(`id`,`org_id`),
	CONSTRAINT `spaces_id_org_id_unique` UNIQUE(`id`,`org_id`),
	CONSTRAINT "spaces_audience" CHECK(case "audience" when 'group' then "group_id" is not null when 'everyone' then "group_id" is null else false end)
);

CREATE INDEX `spaces_group_id_index` ON `spaces` (`group_id`);

CREATE INDEX `spaces_org_id_index` ON `spaces` (`org_id`);

CREATE TABLE sqlite_sequence(name,seq);

CREATE TABLE `stored_files` (
	`diorama_id` text NOT NULL,
	`sha256` text NOT NULL,
	`org_id` text NOT NULL,
	`size` integer NOT NULL,
	`reserved_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)),
	`deletion_lease_id` text,
	`deletion_lease_expires_at` integer,
	CONSTRAINT `stored_files_pk` PRIMARY KEY(`diorama_id`, `sha256`),
	CONSTRAINT `fk_stored_files_org_id_orgs_id_fk` FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`)
);

CREATE INDEX `stored_files_org_id_index` ON `stored_files` (`org_id`);

CREATE INDEX `stored_files_reserved_at_index` ON `stored_files` (`reserved_at`) WHERE ("stored_files"."reserved_at" is not null);

CREATE TABLE `users` (
	`id` text PRIMARY KEY,
	`email` text,
	`folded_email` text,
	`email_verified` integer DEFAULT false NOT NULL,
	`name` text,
	`created_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL
);

CREATE INDEX `users_folded_email_index` ON `users` (`folded_email`);

CREATE TABLE `version_files` (
	`version_id` text NOT NULL,
	`path` text NOT NULL,
	`sha256` text NOT NULL,
	`size` integer NOT NULL,
	`content_type` text NOT NULL,
	CONSTRAINT `version_files_pk` PRIMARY KEY(`version_id`, `path`),
	CONSTRAINT `fk_version_files_version_id_diorama_versions_id_fk` FOREIGN KEY (`version_id`) REFERENCES `diorama_versions`(`id`) ON DELETE CASCADE
);

CREATE VIEW `live_dioramas` AS select "id", "org_id", "owner_id", "space_id", "current_version_id", "created_at", "updated_at", "archived_at", "deleted_at" from "dioramas" where ("dioramas"."deleted_at" is null);

CREATE VIEW `live_drafts` AS select "drafts"."id", "drafts"."user_id", "drafts"."org_id", "drafts"."diorama_id", "drafts"."base_version_id" from "drafts" inner join "grants" on (("grants"."id" = "drafts"."grant_id") and ("grants"."user_id" = "drafts"."user_id") and ("grants"."org_id" = "drafts"."org_id")) where (("drafts"."expires_at" > (cast(round(unixepoch('subsec') * 1000) as integer))) and ("grants"."expires_at" > (cast(round(unixepoch('subsec') * 1000) as integer))));
