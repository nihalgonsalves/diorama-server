import { z } from "zod";

export const feedbackKinds = ["missing", "broken", "confusing", "idea"] as const;

export const feedbackImpacts = ["blocked", "worked-around", "minor"] as const;

const feedbackReportSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("agent"),
    kind: z.enum(feedbackKinds),
    summary: z.string(),
    impact: z.enum(feedbackImpacts),
    tool: z.string().optional(),
  }),
]);

export type FeedbackReport = z.infer<typeof feedbackReportSchema>;

export const clientCapabilityNames = [
  "mcp-apps",
  "form-prompts",
  "url-prompts",
  "sampling",
  "roots",
] as const;

export type ClientCapability = (typeof clientCapabilityNames)[number];

const clientCapabilitiesSchema = z.array(z.enum(clientCapabilityNames)).nullable();

export type NewFeedback = {
  serverVersion: string;
  clientName: string | null;
  clientVersion: string | null;
  /** Null if the client didn't say, as clients of the older protocol don't. */
  clientCapabilities: ClientCapability[] | null;
  report: FeedbackReport;
};

export type NewFeedbackDetails = {
  details: string;
  note: string | null;
  userAgent: string | null;
};

export type StoredFeedback = NewFeedback & {
  id: string;
  createdAt: Temporal.Instant;
  shared:
    | (NewFeedbackDetails & {
        name: string | null;
        email: string | null;
        expiresAt: Temporal.Instant;
      })
    | undefined;
};

export const keepFeedbackDetailsFor = Temporal.Duration.from({ days: 90 });

export type AttachOutcome = "attached" | "already-attached" | "report-missing";

/** Only a report's details record who sent it. */
export type FeedbackStore = {
  save: (feedback: NewFeedback) => Promise<string>;
  attachDetails: (
    reportId: string,
    userId: string,
    details: NewFeedbackDetails,
  ) => Promise<AttachOutcome>;
  list: (page: { limit: number; offset: number }) => Promise<StoredFeedback[]>;
  delete: (reportId: string) => Promise<void>;
  deleteExpired: () => Promise<void>;
};

export const feedbackFromRow = ({
  clientCapabilities,
  report,
  details,
  note,
  userAgent,
  expiresAt,
  name,
  email,
  ...row
}: Omit<StoredFeedback, "clientCapabilities" | "report" | "shared"> & {
  clientCapabilities: unknown;
  report: unknown;
  details: string | null;
  note: string | null;
  userAgent: string | null;
  expiresAt: Temporal.Instant | null;
  name: string | null;
  email: string | null;
}): StoredFeedback => ({
  ...row,
  clientCapabilities: clientCapabilitiesSchema.parse(clientCapabilities),
  report: feedbackReportSchema.parse(report),
  shared:
    details === null || expiresAt === null
      ? undefined
      : { details, note, userAgent, expiresAt, name, email },
});
