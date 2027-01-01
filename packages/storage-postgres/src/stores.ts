import type { Stores } from "@diorama-server/core/stores";

import { createPostgresAccountDeletionStore } from "./account-deletion-store.ts";
import { createPostgresChangeFeed } from "./change-feed.ts";
import { createPostgresCommentEventStore } from "./comment-event-store.ts";
import { createPostgresCommentStore } from "./comment-store.ts";
import { createPostgresContentStore } from "./content-store.ts";
import { createPostgresDataStore } from "./data-store.ts";
import type { Database } from "./database.ts";
import { createPostgresDioramaStore } from "./diorama-store.ts";
import { createPostgresDraftStore } from "./draft-store.ts";
import { createPostgresEventSubscriptionStore } from "./event-subscription-store.ts";
import { createPostgresFeedbackStore } from "./feedback-store.ts";
import { createPostgresInvitationStore } from "./invitation-store.ts";
import { createPostgresMemberStore } from "./member-store.ts";
import { createPostgresOAuthStore } from "./oauth-store.ts";
import { createPostgresOrgStore } from "./org-store.ts";
import { createPostgresSharingProposalStore } from "./proposal-store.ts";
import { createPostgresProviderCheckStore } from "./provider-check-store.ts";
import { createPostgresSessionStore } from "./session-store.ts";
import { createPostgresSharingStore } from "./sharing-store.ts";
import { createPostgresSpaceStore } from "./space-store.ts";

export const createPostgresStores = (db: Database): Stores => ({
  accountDeletions: createPostgresAccountDeletionStore(db),
  dioramas: createPostgresDioramaStore(db),
  changes: createPostgresChangeFeed(db),
  commentEvents: createPostgresCommentEventStore(db),
  comments: createPostgresCommentStore(db),
  content: createPostgresContentStore(db),
  data: createPostgresDataStore(db),
  eventSubscriptions: createPostgresEventSubscriptionStore(db),
  feedback: createPostgresFeedbackStore(db),
  invitations: createPostgresInvitationStore(db),
  members: createPostgresMemberStore(db),
  oauth: createPostgresOAuthStore(db),
  orgs: createPostgresOrgStore(db),
  providerChecks: createPostgresProviderCheckStore(db),
  sessions: createPostgresSessionStore(db),
  sharing: createPostgresSharingStore(db),
  sharingProposals: createPostgresSharingProposalStore(db),
  spaces: createPostgresSpaceStore(db),
  drafts: createPostgresDraftStore(db),
});
