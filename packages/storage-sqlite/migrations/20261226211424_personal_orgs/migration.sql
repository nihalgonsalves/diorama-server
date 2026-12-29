CREATE TABLE `org_publishes` (
	`org_id` text PRIMARY KEY,
	`window_start` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	`count` integer NOT NULL,
	CONSTRAINT `fk_org_publishes_org_id_orgs_id_fk` FOREIGN KEY (`org_id`) REFERENCES `orgs`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE `orgs` ADD `kind` text DEFAULT 'team' NOT NULL;--> statement-breakpoint
CREATE INDEX `dioramas_org_id_index` ON `dioramas` (`org_id`);--> statement-breakpoint
CREATE INDEX `stored_files_org_id_index` ON `stored_files` (`org_id`);