ALTER TABLE `authorization_codes` ADD `shares_from_chat` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `grants` ADD `shares_from_chat` integer DEFAULT false NOT NULL;