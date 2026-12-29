/**
 * Anchors are made by diorama pages, which are untrusted: every field is capped, and they are only
 * ever shown as text.
 */
import { z } from "zod";

import { commentLimits } from "./comment-limits.ts";

const offset = z.int().min(0).max(100_000_000);

const quoteSchema = (maxLength: number) =>
  z.object({
    exact: z.string().max(maxLength),
    prefix: z.string().max(commentLimits.maxContextLength),
    suffix: z.string().max(commentLimits.maxContextLength),
  });

const cssName = String.raw`(?:[\w\u0080-\uffff-]|\\[\da-f]{1,2} |\\.)+`;
const cssPosition = String.raw`${cssName}:nth-of-type\(\d+\)`;
/** Other selectors can take much longer to match in each reader's browser. */
const pickedSelectorPattern = new RegExp(
  `^(?:#${cssName}|body|${cssPosition})(?: > ${cssPosition})*$`,
);

const targetFields = {
  selector: z.string().max(commentLimits.maxSelectorLength).regex(pickedSelectorPattern).optional(),
  quote: quoteSchema(commentLimits.maxQuoteLength).optional(),
  position: z.object({ start: offset, end: offset }).optional(),
};

const elementTarget = z.object({ kind: z.literal("element"), ...targetFields });
const textTarget = z.object({ kind: z.literal("text"), ...targetFields });

const groupPartSchema = z.discriminatedUnion("kind", [
  elementTarget,
  textTarget.extend({ quote: quoteSchema(commentLimits.maxPartQuoteLength).optional() }),
]);

const label = z.string().min(1).max(commentLimits.maxLabelLength);

const groupSchema = z.object({
  kind: z.literal("group"),
  label,
  parts: z.array(groupPartSchema).min(commentLimits.minGroupParts).max(commentLimits.maxGroupParts),
});

/** What a page reports: it doesn't choose which file its anchors are on. */
export const pickedAnchorSchema = z.discriminatedUnion("kind", [
  elementTarget.extend({ label }),
  textTarget.extend({ label }),
  groupSchema,
]);

const page = z.string().min(1).max(256);

export const anchorSchema = z.discriminatedUnion("kind", [
  elementTarget.extend({ page, label }),
  textTarget.extend({ page, label }),
  groupSchema.extend({ page }),
]);

export type Anchor = z.infer<typeof anchorSchema>;
