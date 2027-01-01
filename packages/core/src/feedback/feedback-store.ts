import { z } from "zod";

export const feedbackKinds = ["missing", "broken", "confusing", "idea"] as const;

export const feedbackImpacts = ["blocked", "worked-around", "minor"] as const;

export const viewErrorCodes = [
  "server-tools-missing",
  "frame-origins-unsupported",
  "view-call-failed",
  "view-result-unusable",
  "frame-origin-refused",
  "page-no-answer",
  "page-not-shown",
  "cookies-refused",
  "page-load-failed",
] as const;

export type ViewErrorCode = (typeof viewErrorCodes)[number];

export const hostCapabilityNames = [
  "openLinks",
  "downloadFile",
  "serverTools",
  "serverResources",
  "logging",
  "sandbox",
  "updateModelContext",
  "message",
  "sampling",
  "viewState",
  "experimental",
] as const;

export type HostCapability = (typeof hostCapabilityNames)[number];

export const hostDisplayModes = ["inline", "fullscreen", "pip"] as const;
export const hostThemes = ["light", "dark"] as const;

const viewDiagnosticsSchema = z.object({
  host_name: z.string().nullable(),
  host_version: z.string().nullable(),
  host_capabilities: z.array(z.enum(hostCapabilityNames)),
  display_mode: z.enum(hostDisplayModes),
  theme: z.enum(hostThemes).nullable(),
  view_width: z.number(),
  view_height: z.number(),
  user_agent: z.string(),
  framed_in: z.array(z.string()).nullable(),
});

export type ViewDiagnostics = z.infer<typeof viewDiagnosticsSchema>;

const feedbackReportSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("agent"),
    kind: z.enum(feedbackKinds),
    summary: z.string(),
    impact: z.enum(feedbackImpacts),
    tool: z.string().optional(),
  }),
  z.object({
    type: z.literal("view"),
    view_error: z.enum(viewErrorCodes),
    note: z.string().optional(),
    diagnostics: viewDiagnosticsSchema,
  }),
]);

export type FeedbackReport = z.infer<typeof feedbackReportSchema>;
export type AgentReport = Extract<FeedbackReport, { type: "agent" }>;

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
  list: (page: {
    type?: FeedbackReport["type"] | undefined;
    limit: number;
    offset: number;
  }) => Promise<StoredFeedback[]>;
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
