import { onOneLine } from "@diorama-server/core/auth/display-names";
import {
  feedbackImpacts,
  feedbackKinds,
  type FeedbackReport,
  hostCapabilityNames,
  hostDisplayModes,
  hostThemes,
  type NewFeedback,
  type NewFeedbackDetails,
  viewErrorCodes,
} from "@diorama-server/core/feedback/feedback-store";
import { includesTypeId, type TypeId, uuidFromTypeIdSchema } from "@diorama-server/core/type-ids";
import { isStorableText } from "@diorama-server/protocol/data";
import { z } from "zod";

import { pagedInputSchema } from "./library.ts";
import { maxReducedOriginLength, reducedOriginPattern } from "./reduced-origin.ts";

/** The last label must be letters, so that `three@0.170.0` isn't an address. */
const emailPattern = /[^\s@]@(?:[\p{L}\p{M}\p{N}-]+\.)+\p{L}[\p{L}\p{M}]/u;
const urlPattern = /(?::\/\/\/?|\bwww\.)[\p{L}\p{N}[]/iu;

// The length comes first and aborts, so that no other check reads a huge text.
const freeTextSchema = (maxLength: number) =>
  z.string().max(maxLength, { abort: true }).trim().refine(isStorableText, "Use valid text.");

const agentAdvice = {
  email: "Remove the email addresses, describe the problem without them, and try again.",
  url: "Remove the URLs, describe the problem without them, and try again.",
  id: "Remove the ids, such as dio_…, describe the problem without them, and try again.",
};

const personAdvice: typeof agentAdvice = {
  email: "Take out the email addresses. A report can’t hold any.",
  url: "Take out the links. A report can’t hold any.",
  id: "Take out the ids, such as dio_…. A report can’t hold any.",
};

const holdsNoEmail = (text: string) => !emailPattern.test(text);

const unlinkedTextSchema = (maxLength: number, advice = agentAdvice) =>
  freeTextSchema(maxLength)
    .refine(holdsNoEmail, advice.email)
    .refine((text) => !urlPattern.test(text), advice.url)
    .refine((text) => !includesTypeId(text), advice.id);

export const submitFeedbackInputSchema = z.object({
  kind: z
    .enum(feedbackKinds)
    .describe(
      "missing: you needed something that this server can't do. broken: something failed or gave a wrong result. confusing: a tool, its description, or its result misled you. idea: an improvement.",
    ),
  summary: unlinkedTextSchema(1000)
    .min(1)
    .describe(
      "What you tried, what happened, and what you expected, in general terms. It is sent without asking the user. Never include names, email addresses, URLs, ids, file contents, or anything from the user's dioramas or messages.",
    ),
  impact: z.enum(feedbackImpacts).describe("How much it affected the user's task."),
  tool: unlinkedTextSchema(128)
    .optional()
    .describe("The name of this server's tool that it's about."),
  personal_details: freeTextSchema(4000)
    .optional()
    .describe(
      "Only if the summary isn't enough: details that could identify the user or show their content. Where the client can ask, the user sees all of it and decides whether to share it. Never include passwords or tokens.",
    ),
});

export const maxNoteLength = 1000;

export const feedbackAnswerSchema = z.object({
  note: freeTextSchema(maxNoteLength).nullish(),
});

export const submitFeedbackOutputSchema = z.object({
  status: z.enum(["sent", "sent-with-details", "sent-without-details", "not-sent"]),
  message: z.string(),
});

export const viewNoteSchema = unlinkedTextSchema(maxNoteLength, personAdvice);

const lineSchema = (maxLength: number) =>
  z
    .string()
    .max(maxLength, { abort: true })
    .transform(onOneLine)
    .refine(holdsNoEmail, personAdvice.email)
    .refine((text) => !includesTypeId(text), personAdvice.id);

/** Checks the length before the items, which `z.array(item).max()` doesn't. */
const shortListSchema = <Item extends z.ZodType>(item: Item, maxLength: number) =>
  z.array(z.any()).max(maxLength, { abort: true }).pipe(z.array(item));

export const maxUserAgentLength = 300;
export const maxFramedIn = 10;
const viewPixelsSchema = z.int().min(0).max(100_000);

export const submitViewFeedbackInputSchema = z.object({
  view_error: z.enum(viewErrorCodes),
  note: viewNoteSchema.optional(),
  diagnostics: z.object({
    host_name: lineSchema(80).nullable(),
    host_version: lineSchema(80).nullable(),
    host_capabilities: shortListSchema(z.enum(hostCapabilityNames), hostCapabilityNames.length),
    display_mode: z.enum(hostDisplayModes),
    theme: z.enum(hostThemes).nullable(),
    view_width: viewPixelsSchema,
    view_height: viewPixelsSchema,
    user_agent: lineSchema(maxUserAgentLength),
    framed_in: shortListSchema(
      z
        .string()
        .max(maxReducedOriginLength, { abort: true })
        .regex(reducedOriginPattern, "Shorten the origins."),
      maxFramedIn,
    ).nullable(),
  }),
});

export const submitViewFeedbackOutputSchema = z.object({ status: z.enum(["sent", "not-sent"]) });

export const viewFeedbackStatusSchema = z.object({
  available: z.boolean(),
  read_by: z.string(),
});

export const feedbackSources = ["agents", "views"] as const;
export type FeedbackSource = (typeof feedbackSources)[number];

export const reportTypeFrom: Record<FeedbackSource, FeedbackReport["type"]> = {
  agents: "agent",
  views: "view",
};

export const feedbackListInputSchema = pagedInputSchema.extend({
  from: z.enum(feedbackSources).optional(),
});

export type FeedbackListInput = z.infer<typeof feedbackListInputSchema>;

export const deleteFeedbackInputSchema = z.object({
  org_id: uuidFromTypeIdSchema("org"),
  report_id: uuidFromTypeIdSchema("fbk"),
});

export type FeedbackEntry = NewFeedback & {
  id: TypeId<"fbk">;
  created_at: string;
  shared:
    | (NewFeedbackDetails & { name: string | null; email: string | null; expires_at: string })
    | undefined;
};
