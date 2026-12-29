PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_comments` (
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
	CONSTRAINT `fk_comments_thread_id_comments_id_fk` FOREIGN KEY (`thread_id`) REFERENCES `__new_comments`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_comments_author_id_users_id_fk` FOREIGN KEY (`author_id`) REFERENCES `users`(`id`),
	CONSTRAINT `fk_comments_resolved_by_users_id_fk` FOREIGN KEY (`resolved_by`) REFERENCES `users`(`id`) ON DELETE SET NULL,
	CONSTRAINT `comments_diorama_id_seq_unique` UNIQUE(`diorama_id`,`seq`),
	CONSTRAINT "comments_deleted" CHECK(("author_id" is null) = ("body" is null) and ("author_id" is not null or "thread_id" is null))
);
--> statement-breakpoint
INSERT INTO `__new_comments`(`id`, `diorama_id`, `version_id`, `thread_id`, `author_id`, `agent`, `agent_grant_id`, `via_app`, `seq`, `body`, `anchor`, `created_at`, `resolved_at`, `resolved_by`) SELECT `id`, `diorama_id`, `version_id`, `thread_id`, `author_id`, `agent`, `agent_grant_id`, `via_app`, `seq`, `body`, `anchor`, `created_at`, `resolved_at`, `resolved_by` FROM `comments`;--> statement-breakpoint
DROP TABLE `comments`;--> statement-breakpoint
ALTER TABLE `__new_comments` RENAME TO `comments`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `comments_diorama_id_created_at_index` ON `comments` (`diorama_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `comments_version_id_index` ON `comments` (`version_id`);--> statement-breakpoint
CREATE INDEX `comments_thread_id_index` ON `comments` (`thread_id`);--> statement-breakpoint
CREATE INDEX `comments_author_id_created_at_index` ON `comments` (`author_id`,`created_at`);