CREATE TABLE `sharing_proposals` (
	`id` text PRIMARY KEY,
	`diorama_id` text NOT NULL,
	`proposed_by` text NOT NULL,
	`grant_id` text NOT NULL,
	`additions` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`created_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	`expires_at` integer NOT NULL,
	CONSTRAINT `fk_sharing_proposals_diorama_id_dioramas_id_fk` FOREIGN KEY (`diorama_id`) REFERENCES `dioramas`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_sharing_proposals_proposed_by_users_id_fk` FOREIGN KEY (`proposed_by`) REFERENCES `users`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_sharing_proposals_grant_id_grants_id_fk` FOREIGN KEY (`grant_id`) REFERENCES `grants`(`id`) ON DELETE CASCADE,
	CONSTRAINT "sharing_proposals_status" CHECK("status" in ('pending', 'approved', 'denied', 'replaced'))
);
--> statement-breakpoint
ALTER TABLE `authorization_codes` ADD `shares_from_chat` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `grants` ADD `shares_from_chat` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX `sharing_proposals_diorama_id_index` ON `sharing_proposals` (`diorama_id`);--> statement-breakpoint
CREATE INDEX `sharing_proposals_proposed_by_created_at_index` ON `sharing_proposals` (`proposed_by`,`created_at`);--> statement-breakpoint
CREATE INDEX `sharing_proposals_grant_id_index` ON `sharing_proposals` (`grant_id`);--> statement-breakpoint
CREATE INDEX `sharing_proposals_expires_at_index` ON `sharing_proposals` (`expires_at`);