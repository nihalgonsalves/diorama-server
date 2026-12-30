import * as z from "zod/mini";

import type { Changes, ChangeTopic } from "./change-feed.ts";

export const changeTopicSchema = z.enum([
  "data",
  "comments",
  "versions",
  "access",
  "proposals",
  "org-library",
  "person-library",
  "account",
]);

const lookAgainSchema = z.record(z.string(), z.never());

export const changeSchemas: { [Topic in ChangeTopic]: z.ZodMiniType<Changes[Topic]> } = {
  data: z.object({ seq: z.int(), paths: z.nullable(z.array(z.string())) }),
  comments: lookAgainSchema,
  versions: lookAgainSchema,
  access: lookAgainSchema,
  proposals: lookAgainSchema,
  "org-library": lookAgainSchema,
  "person-library": lookAgainSchema,
  account: lookAgainSchema,
};
