CREATE INDEX "authorization_codes_user_id_org_id_index" ON "authorization_codes" ("user_id","org_id");--> statement-breakpoint
CREATE INDEX "authorization_codes_issuer_subject_index" ON "authorization_codes" ("issuer","subject");--> statement-breakpoint
CREATE INDEX "content_bootstraps_user_id_org_id_index" ON "content_bootstraps" ("user_id","org_id");--> statement-breakpoint
CREATE INDEX "diorama_files_to_delete_org_id_index" ON "diorama_files_to_delete" ("org_id");--> statement-breakpoint
CREATE INDEX "download_tokens_user_id_org_id_index" ON "download_tokens" ("user_id","org_id");--> statement-breakpoint
CREATE INDEX "download_tokens_diorama_id_index" ON "download_tokens" ("diorama_id");--> statement-breakpoint
CREATE INDEX "drafts_user_id_org_id_index" ON "drafts" ("user_id","org_id");--> statement-breakpoint
CREATE INDEX "pending_consents_issuer_subject_index" ON "pending_consents" ("issuer","subject");