import {
  feedbackFromRow,
  type FeedbackStore,
  keepFeedbackDetailsFor,
} from "@diorama-server/core/feedback/feedback-store";
import { and, desc, eq } from "drizzle-orm";

import { expiresIn, isExpired, isLive } from "./columns.ts";
import type { Database } from "./database.ts";
import { jsonText, valueFor } from "./expressions.ts";
import { feedbackDetails, feedbackReports, users } from "./schema.ts";

export const createPostgresFeedbackStore = (db: Database): FeedbackStore => ({
  save: async (feedback) => {
    const [saved] = await db
      .insert(feedbackReports)
      .values(feedback)
      .returning({ id: feedbackReports.id });
    if (!saved) throw new Error("Saving feedback returned no row");
    return saved.id;
  },

  attachDetails: async (reportId, userId, { details, note, userAgent }) => {
    const [attached] = await db
      .insert(feedbackDetails)
      .select(
        db
          .select({
            reportId: feedbackReports.id,
            userId: valueFor(feedbackDetails.userId, userId),
            details: valueFor(feedbackDetails.details, details),
            note: valueFor(feedbackDetails.note, note),
            userAgent: valueFor(feedbackDetails.userAgent, userAgent),
            expiresAt: expiresIn(keepFeedbackDetailsFor).as("expires_at"),
          })
          .from(feedbackReports)
          .where(eq(feedbackReports.id, reportId)),
      )
      .onConflictDoNothing()
      .returning({ reportId: feedbackDetails.reportId });
    if (attached) return "attached";
    return (await db.$count(feedbackDetails, eq(feedbackDetails.reportId, reportId))) > 0
      ? "already-attached"
      : "report-missing";
  },

  list: async ({ type, limit, offset }) => {
    const rows = await db
      .select({
        id: feedbackReports.id,
        createdAt: feedbackReports.createdAt,
        serverVersion: feedbackReports.serverVersion,
        clientName: feedbackReports.clientName,
        clientVersion: feedbackReports.clientVersion,
        clientCapabilities: feedbackReports.clientCapabilities,
        report: feedbackReports.report,
        details: feedbackDetails.details,
        note: feedbackDetails.note,
        userAgent: feedbackDetails.userAgent,
        expiresAt: feedbackDetails.expiresAt,
        name: users.name,
        email: users.email,
      })
      .from(feedbackReports)
      .leftJoin(
        feedbackDetails,
        and(eq(feedbackDetails.reportId, feedbackReports.id), isLive(feedbackDetails.expiresAt)),
      )
      .leftJoin(users, eq(users.id, feedbackDetails.userId))
      .where(type && eq(jsonText(feedbackReports.report, "type"), type))
      .orderBy(desc(feedbackReports.createdAt), desc(feedbackReports.id))
      .limit(limit)
      .offset(offset);
    return rows.map(feedbackFromRow);
  },

  delete: async (reportId) => {
    await db.delete(feedbackReports).where(eq(feedbackReports.id, reportId));
  },

  deleteExpired: async () => {
    await db.delete(feedbackDetails).where(isExpired(feedbackDetails.expiresAt));
  },
});
