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
--> statement-breakpoint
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
--> statement-breakpoint
-- D1 can't turn foreign keys off, and dropping a table deletes the rows that refer to its rows. So
-- the rows get other ids before the drop, and then nothing refers to them. Deferred foreign keys
-- allow that until the transaction ends, when the rows are back with their own ids. Outside a
-- transaction, the first update fails and nothing is lost.
DROP VIEW `live_dioramas`;--> statement-breakpoint
PRAGMA defer_foreign_keys=ON;--> statement-breakpoint
CREATE TABLE `__old_dioramas` AS SELECT * FROM `dioramas`;--> statement-breakpoint
UPDATE `dioramas` SET `id` = 'replaced:' || `id`;--> statement-breakpoint
DROP TABLE `dioramas`;--> statement-breakpoint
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
--> statement-breakpoint
INSERT INTO `dioramas`(`id`, `org_id`, `owner_id`, `current_version_id`, `access_version`, `created_at`, `updated_at`, `archived_at`, `deleted_at`) SELECT `id`, `org_id`, `owner_id`, `current_version_id`, `access_version`, `created_at`, `updated_at`, `archived_at`, `deleted_at` FROM `__old_dioramas`;--> statement-breakpoint
DROP TABLE `__old_dioramas`;--> statement-breakpoint
CREATE TABLE `__old_diorama_versions` AS SELECT * FROM `diorama_versions`;--> statement-breakpoint
UPDATE `diorama_versions` SET `id` = 'replaced:' || `id`;--> statement-breakpoint
DROP TABLE `diorama_versions`;--> statement-breakpoint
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
--> statement-breakpoint
INSERT INTO `diorama_versions`(`id`, `diorama_id`, `number`, `title`, `description`, `search_text`, `thumbnail_path`, `data_rules`, `created_by`, `created_at`) SELECT `id`, `diorama_id`, `number`, `title`, `description`, `search_text`, `thumbnail_path`, `data_rules`, `created_by`, `created_at` FROM `__old_diorama_versions`;--> statement-breakpoint
DROP TABLE `__old_diorama_versions`;--> statement-breakpoint
CREATE TABLE `__new_membership_groups` (
	`user_id` text NOT NULL,
	`org_id` text NOT NULL,
	`group_id` text NOT NULL,
	CONSTRAINT `membership_groups_pk` PRIMARY KEY(`user_id`, `org_id`, `group_id`),
	CONSTRAINT `fk_membership_groups_user_id_org_id_memberships_user_id_org_id_fk` FOREIGN KEY (`user_id`,`org_id`) REFERENCES `memberships`(`user_id`,`org_id`) ON DELETE CASCADE,
	CONSTRAINT `fk_membership_groups_group_id_org_id_groups_id_org_id_fk` FOREIGN KEY (`group_id`,`org_id`) REFERENCES `groups`(`id`,`org_id`) ON DELETE CASCADE
);
--> statement-breakpoint
INSERT INTO `groups`(`id`, `org_id`, `source`, `name`) SELECT lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', 1 + (random() & 3), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))), `org_id`, 'provider', `name` FROM (SELECT DISTINCT `org_id`, `name` FROM `membership_groups`);--> statement-breakpoint
INSERT INTO `__new_membership_groups`(`user_id`, `org_id`, `group_id`) SELECT `membership_groups`.`user_id`, `membership_groups`.`org_id`, `groups`.`id` FROM `membership_groups` INNER JOIN `groups` ON `groups`.`org_id` = `membership_groups`.`org_id` AND `groups`.`source` = 'provider' AND `groups`.`name` = `membership_groups`.`name`;--> statement-breakpoint
DROP TABLE `membership_groups`;--> statement-breakpoint
ALTER TABLE `__new_membership_groups` RENAME TO `membership_groups`;--> statement-breakpoint
CREATE INDEX `dioramas_org_id_index` ON `dioramas` (`org_id`);--> statement-breakpoint
CREATE INDEX `dioramas_owner_id_index` ON `dioramas` (`owner_id`);--> statement-breakpoint
CREATE INDEX `dioramas_org_listed_index` ON `dioramas` (`org_id`,`updated_at`,`id`) WHERE "dioramas"."archived_at" is null and "dioramas"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX `dioramas_listed_index` ON `dioramas` (`owner_id`,`updated_at`,`id`) WHERE "dioramas"."archived_at" is null and "dioramas"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX `dioramas_archived_index` ON `dioramas` (`owner_id`,`updated_at`,`id`) WHERE "dioramas"."archived_at" is not null and "dioramas"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX `dioramas_deleted_index` ON `dioramas` (`owner_id`,`deleted_at`,`id`) WHERE ("dioramas"."deleted_at" is not null);--> statement-breakpoint
CREATE INDEX `dioramas_space_id_index` ON `dioramas` (`space_id`);--> statement-breakpoint
CREATE INDEX `dioramas_space_listed_index` ON `dioramas` (`space_id`,`updated_at`,`id`) WHERE "dioramas"."archived_at" is null and "dioramas"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX `dioramas_space_archived_index` ON `dioramas` (`space_id`,`updated_at`,`id`) WHERE "dioramas"."archived_at" is not null and "dioramas"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX `dioramas_space_deleted_index` ON `dioramas` (`space_id`,`deleted_at`,`id`) WHERE ("dioramas"."deleted_at" is not null);--> statement-breakpoint
CREATE INDEX `diorama_versions_created_by_index` ON `diorama_versions` (`created_by`);--> statement-breakpoint
CREATE INDEX `membership_groups_group_id_index` ON `membership_groups` (`group_id`);--> statement-breakpoint
CREATE INDEX `spaces_org_id_index` ON `spaces` (`org_id`);--> statement-breakpoint
CREATE INDEX `spaces_group_id_index` ON `spaces` (`group_id`);--> statement-breakpoint
CREATE VIEW `live_dioramas` AS select "id", "org_id", "owner_id", "space_id", "current_version_id", "created_at", "updated_at", "archived_at", "deleted_at" from "dioramas" where ("dioramas"."deleted_at" is null);--> statement-breakpoint
CREATE TABLE `org_events` (
	`id` text PRIMARY KEY,
	`org_id` text NOT NULL,
	`actor_id` text,
	`created_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	`detail` text NOT NULL,
	CONSTRAINT `fk_org_events_org_id_orgs_id_fk` FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_org_events_actor_id_users_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE INDEX `org_events_org_id_created_at_id_index` ON `org_events` (`org_id`,`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `org_events_actor_id_index` ON `org_events` (`actor_id`);