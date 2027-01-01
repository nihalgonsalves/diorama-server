ALTER TABLE `authorization_codes` ADD `sends_feedback` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `grants` ADD `sends_feedback` integer DEFAULT true NOT NULL;