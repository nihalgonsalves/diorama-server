import type { OAuthStore } from "./auth/oauth-store.ts";
import type { ChangeFeed } from "./changes/change-feed.ts";
import { createCommentService } from "./comments/comment-service.ts";
import type { CommentStore } from "./comments/comment-store.ts";
import { createContentAccess } from "./content/content-access.ts";
import type { ContentStore } from "./content/content-store.ts";
import type { FileStore } from "./content/file-store.ts";
import { createDataService } from "./data/data-service.ts";
import type { DataStore } from "./data/data-store.ts";
import { createDioramaService } from "./dioramas/diorama-service.ts";
import type { DioramaStore } from "./dioramas/diorama-store.ts";
import { createDraftAccess } from "./dioramas/draft-access.ts";
import type { DraftStore } from "./dioramas/draft-store.ts";
import { createCommentEventService } from "./events/comment-event-service.ts";
import type { CommentEventStore } from "./events/comment-event-store.ts";
import type { DeliveryScheduler } from "./events/delivery-scheduler.ts";
import { createReadAsGrant } from "./events/read-as-grant.ts";
import type { EventSubscriptionStore } from "./events/subscription-store.ts";
import { createWebhookDeliveries, type WebhookPorts } from "./events/webhook-deliveries.ts";
import { createFeedbackAdminService, createFeedbackService } from "./feedback/feedback-service.ts";
import type { FeedbackStore } from "./feedback/feedback-store.ts";
import type { OrgStore } from "./orgs/org-store.ts";
import { createSpaceService } from "./orgs/space-service.ts";
import type { SpaceStore } from "./orgs/space-store.ts";
import { createInvitationService, type SendInvitation } from "./sharing/invitation-service.ts";
import type { InvitationStore } from "./sharing/invitation-store.ts";
import { createAgentProposalService } from "./sharing/proposal-service.ts";
import type { SharingProposalStore } from "./sharing/proposal-store.ts";
import { createSharingService } from "./sharing/sharing-service.ts";
import type { SharingStore } from "./sharing/sharing-store.ts";

export const createServices = ({
  dioramas,
  files,
  drafts,
  comments,
  changes,
  content,
  sharing,
  sharingProposals: proposals,
  invitations,
  data,
  commentEvents,
  eventSubscriptions,
  feedback,
  oauth,
  orgs,
  spaces,
  deliveryScheduler,
  webhooks,
  sendInvitation,
}: {
  dioramas: DioramaStore;
  files: FileStore;
  drafts: DraftStore;
  comments: CommentStore;
  changes: ChangeFeed;
  content: ContentStore;
  sharing: SharingStore;
  sharingProposals: SharingProposalStore;
  invitations: InvitationStore;
  data: DataStore;
  commentEvents: CommentEventStore;
  eventSubscriptions: EventSubscriptionStore;
  feedback: FeedbackStore;
  oauth: Pick<OAuthStore, "getGrantMember">;
  orgs: Pick<OrgStore, "getOrg">;
  spaces: SpaceStore;
  deliveryScheduler: DeliveryScheduler;
  webhooks: WebhookPorts;
  sendInvitation?: SendInvitation | undefined;
}) => {
  const readAsGrant = createReadAsGrant({ dioramas, commentEvents, grants: oauth });
  const webhookDeliveries = createWebhookDeliveries({
    readAsGrant,
    subscriptions: eventSubscriptions,
    scheduler: deliveryScheduler,
    webhooks,
  });
  const invitationsFor =
    sendInvitation &&
    createInvitationService({ dioramas, invitations, proposals, sharing, sendInvitation });
  const spacesFor = createSpaceService({ orgs, spaces });
  const dioramasFor = createDioramaService({ dioramas, files, drafts, comments, changes });
  return {
    dioramasFor,
    draftAccess: createDraftAccess({ drafts, dioramasFor }),
    commentsFor: createCommentService({ dioramas, comments, changes, deliveryScheduler }),
    commentEventsFor: createCommentEventService({
      dioramas,
      commentEvents,
      readAsGrant,
      changes,
      subscriptions: eventSubscriptions,
      deliveries: webhookDeliveries,
      webhooks,
    }),
    webhookDeliveries,
    sharingFor: createSharingService({ dioramas, sharing, proposals }),
    proposalsFor: createAgentProposalService({
      dioramas,
      proposals,
      sharing,
      changes,
      invitationsFor,
    }),
    invitationsFor,
    spacesFor,
    feedbackFor: createFeedbackService({ feedback }),
    feedbackAdminFor: createFeedbackAdminService({ feedback, spacesFor }),
    dataFor: createDataService({ dioramas, data }),
    contentAccess: createContentAccess({ dioramas, content }),
  };
};

export type Services = ReturnType<typeof createServices>;
