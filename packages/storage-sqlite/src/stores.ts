import type { Stores } from "@diorama-server/core/stores";

import { createSqliteAccountDeletionStore } from "./account-deletion-store.ts";
import { createSqliteChangeFeed } from "./change-feed.ts";
import { createSqliteCommentEventStore } from "./comment-event-store.ts";
import { createSqliteCommentStore } from "./comment-store.ts";
import { createSqliteContentStore } from "./content-store.ts";
import { createSqliteDataStore } from "./data-store.ts";
import type { Database, Queries } from "./database.ts";
import { createSqliteDioramaStore } from "./diorama-store.ts";
import { createSqliteDraftStore } from "./draft-store.ts";
import { createSqliteEventSubscriptionStore } from "./event-subscription-store.ts";
import { createSqliteFeedbackStore } from "./feedback-store.ts";
import { createSqliteInvitationStore } from "./invitation-store.ts";
import { createSqliteMemberStore } from "./member-store.ts";
import { createSqliteOAuthStore } from "./oauth-store.ts";
import { createSqliteOrgStore } from "./org-store.ts";
import { createSqliteSharingProposalStore } from "./proposal-store.ts";
import { createSqliteProviderCheckStore } from "./provider-check-store.ts";
import { createSqliteSessionStore } from "./session-store.ts";
import { createSqliteSharingStore } from "./sharing-store.ts";
import { createSqliteSpaceStore } from "./space-store.ts";

export const createSqliteStores = (
  db: Database,
  { queries = { db } }: { queries?: Queries } = {},
): Stores => ({
  accountDeletions: createSqliteAccountDeletionStore(db),
  dioramas: createSqliteDioramaStore(db),
  changes: createSqliteChangeFeed(db),
  commentEvents: createSqliteCommentEventStore(db),
  comments: createSqliteCommentStore(db),
  content: createSqliteContentStore(db),
  data: createSqliteDataStore(db, queries),
  eventSubscriptions: createSqliteEventSubscriptionStore(db),
  feedback: createSqliteFeedbackStore(db),
  invitations: createSqliteInvitationStore(db),
  members: createSqliteMemberStore(db),
  oauth: createSqliteOAuthStore(db),
  orgs: createSqliteOrgStore(db),
  providerChecks: createSqliteProviderCheckStore(db),
  sessions: createSqliteSessionStore(db),
  sharing: createSqliteSharingStore(db),
  sharingProposals: createSqliteSharingProposalStore(db),
  spaces: createSqliteSpaceStore(db),
  drafts: createSqliteDraftStore(db),
});
