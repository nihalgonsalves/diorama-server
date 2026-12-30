import * as z from "zod/mini";

import type { ChangeTopic, DioramaChanges } from "./change-feed.ts";

export const changeTopicSchema = z.enum(["data", "comments", "versions", "access", "proposals"]);

export const changeSchemas: { [Topic in ChangeTopic]: z.ZodMiniType<DioramaChanges[Topic]> } = {
  data: z.object({ seq: z.int(), paths: z.nullable(z.array(z.string())) }),
  comments: z.record(z.string(), z.never()),
  versions: z.record(z.string(), z.never()),
  access: z.record(z.string(), z.never()),
  proposals: z.record(z.string(), z.never()),
};
