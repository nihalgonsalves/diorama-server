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
--> statement-breakpoint
CREATE TABLE `feedback_reports` (
	`id` text PRIMARY KEY,
	`created_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	`server_version` text NOT NULL,
	`client_name` text,
	`client_version` text,
	`client_capabilities` text,
	`report` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `authorization_codes` ADD `sends_feedback` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `grants` ADD `sends_feedback` integer DEFAULT true NOT NULL;--> statement-breakpoint
CREATE INDEX `feedback_details_user_id_index` ON `feedback_details` (`user_id`);--> statement-breakpoint
CREATE INDEX `feedback_details_expires_at_index` ON `feedback_details` (`expires_at`);--> statement-breakpoint
CREATE INDEX `feedback_reports_created_at_id_index` ON `feedback_reports` (`created_at`,`id`);