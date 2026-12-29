CREATE TABLE `email_counts` (
	`counts` text NOT NULL,
	`subject` text NOT NULL,
	`window_start` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL,
	`count` integer NOT NULL,
	CONSTRAINT `email_counts_pk` PRIMARY KEY(`counts`, `subject`)
);
--> statement-breakpoint
CREATE TABLE `email_opt_outs` (
	`folded_email` text PRIMARY KEY,
	`opted_out_at` integer DEFAULT (cast(round(unixepoch('subsec') * 1000) as integer)) NOT NULL
);
--> statement-breakpoint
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
--> statement-breakpoint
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
--> statement-breakpoint
CREATE INDEX `guest_access_user_id_diorama_id_index` ON `guest_access` (`user_id`,`diorama_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `invitations_diorama_id_folded_email_index` ON `invitations` (`diorama_id`,`folded_email`);--> statement-breakpoint
CREATE INDEX `invitations_expires_at_index` ON `invitations` (`expires_at`);--> statement-breakpoint
CREATE INDEX `page_documents_diorama_id_updated_by_bytes_index` ON `page_documents` (`diorama_id`,`updated_by`,`bytes`);