import {
  feedbackImpacts,
  feedbackKinds,
  type NewFeedback,
  type NewFeedbackDetails,
} from "@diorama-server/core/feedback/feedback-store";
import { includesTypeId, type TypeId, uuidFromTypeIdSchema } from "@diorama-server/core/type-ids";
import { isStorableText } from "@diorama-server/protocol/data";
import { z } from "zod";

/** The last label must be letters, so that `three@0.170.0` isn't an address. */
const emailPattern = /[^\s@]@(?:[\p{L}\p{M}\p{N}-]+\.)+\p{L}[\p{L}\p{M}]/u;
const urlPattern = /(?::\/\/\/?|\bwww\.)[\p{L}\p{N}[]/iu;

// The length comes first and aborts, so that no other check reads a huge text.
const freeTextSchema = (maxLength: number) =>
  z.string().max(maxLength, { abort: true }).trim().refine(isStorableText, "Use valid text.");

const unlinkedTextSchema = (maxLength: number) =>
  freeTextSchema(maxLength)
    .refine(
      (text) => !emailPattern.test(text),
      "Remove the email addresses, describe the problem without them, and try again.",
    )
    .refine(
      (text) => !urlPattern.test(text),
      "Remove the URLs, describe the problem without them, and try again.",
    )
    .refine(
      (text) => !includesTypeId(text),
      "Remove the ids, such as dio_…, describe the problem without them, and try again.",
    );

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
