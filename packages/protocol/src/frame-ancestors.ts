import { z } from "zod";

/** An origin as `frame-ancestors` names it, such as `https://claude.ai` or `app://localhost`. */
const frameAncestorSchema = z
  .string()
  .max(128)
  .regex(/^[a-z][a-z\d+.-]*:\/\/[a-z\d.-]+(?::\d{1,5})?$/);

export const maxFrameAncestors = 8;

export const frameAncestorsUpTo = (max: number) =>
  z
    .tuple([frameAncestorSchema], frameAncestorSchema.or(z.literal("file://")))
    .refine((ancestors) => ancestors.length <= max && !ancestors.slice(0, -1).includes("file://"));

export const frameAncestorsSchema = frameAncestorsUpTo(maxFrameAncestors);

export type FrameAncestors = z.infer<typeof frameAncestorsSchema>;
