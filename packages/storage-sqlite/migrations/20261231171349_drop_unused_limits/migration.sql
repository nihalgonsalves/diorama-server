PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_sharing_proposals` (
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
--> statement-breakpoint
INSERT INTO `__new_sharing_proposals`(`id`, `diorama_id`, `proposed_by`, `grant_id`, `additions`, `status`, `expires_at`) SELECT `id`, `diorama_id`, `proposed_by`, `grant_id`, `additions`, `status`, `expires_at` FROM `sharing_proposals` WHERE `status` <> 'replaced';--> statement-breakpoint
DROP TABLE `sharing_proposals`;--> statement-breakpoint
ALTER TABLE `__new_sharing_proposals` RENAME TO `sharing_proposals`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `sharing_proposals_diorama_id_index` ON `sharing_proposals` (`diorama_id`);--> statement-breakpoint
CREATE INDEX `sharing_proposals_proposed_by_index` ON `sharing_proposals` (`proposed_by`);--> statement-breakpoint
CREATE INDEX `sharing_proposals_grant_id_index` ON `sharing_proposals` (`grant_id`);--> statement-breakpoint
CREATE INDEX `sharing_proposals_expires_at_index` ON `sharing_proposals` (`expires_at`);--> statement-breakpoint
DROP TABLE `person_searches`;--> statement-breakpoint
ALTER TABLE `drafts` DROP COLUMN `bytes_written`;