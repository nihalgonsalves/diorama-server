import * as z from "zod/mini";

export const versionsEndpoint = "/_diorama/versions/v1/watch";

export const currentVersionEvent = "current";

export const currentVersionSchema = z.object({
  versionId: z.templateLiteral(["ver_", z.string()]),
});
