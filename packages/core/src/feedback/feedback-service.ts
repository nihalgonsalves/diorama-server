import { notFound } from "../auth/authorization.ts";
import type { Principal } from "../auth/principal.ts";
import type { OrgSession } from "../auth/session-store.ts";
import type { createSpaceService } from "../orgs/space-service.ts";
import { createInMemoryRateLimiter } from "../rate-limiter.ts";

import type {
  FeedbackReport,
  FeedbackStore,
  NewFeedback,
  NewFeedbackDetails,
} from "./feedback-store.ts";

export const feedbackRateLimit = { count: 10, per: Temporal.Duration.from({ hours: 1 }) };

export const createFeedbackService = ({ feedback }: { feedback: FeedbackStore }) => {
  const limiter = createInMemoryRateLimiter(feedbackRateLimit);
  return ({ id: userId }: Principal) => ({
    submit: async (report: NewFeedback) =>
      limiter.take(userId) === "taken"
        ? { outcome: "stored" as const, id: await feedback.save(report) }
        : { outcome: "rate-limited" as const },

    attachDetails: async (reportId: string, details: NewFeedbackDetails) =>
      feedback.attachDetails(reportId, userId, details),
  });
};

/** Reports belong to no org, because a server with a team org has only that one. */
export const createFeedbackAdminService =
  ({
    feedback,
    spacesFor,
  }: {
    feedback: FeedbackStore;
    spacesFor: ReturnType<typeof createSpaceService>;
  }) =>
  (session: OrgSession, orgId: string) => {
    const authorize = async () => spacesFor(session, orgId).authorizeAdmin();
    return {
      list: async ({
        type,
        limit,
        offset,
      }: {
        type?: FeedbackReport["type"] | undefined;
        limit: number;
        offset: number;
      }) => {
        if ((await authorize()).outcome !== "allowed") return notFound;
        const reports = await feedback.list({ type, limit: limit + 1, offset });
        return {
          outcome: "listed" as const,
          reports: reports.slice(0, limit),
          hasNext: reports.length > limit,
        };
      },

      delete: async (reportId: string) => {
        if ((await authorize()).outcome !== "allowed") return notFound;
        await feedback.delete(reportId);
        return { outcome: "deleted" as const };
      },
    };
  };
