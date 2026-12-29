import { z } from "zod";

import { memberSummarySchema } from "./member.ts";

export const clientInfoSchema = z.object({
  principal: memberSummarySchema.omit({ orgSlug: true }),
  token: z.object({
    clientId: z.string().optional(),
    scopes: z.array(z.string()).optional(),
    expiresAt: z.number().optional(),
    resource: z.string().optional(),
  }),
  mcpClient: z
    .object({ name: z.string(), version: z.string(), title: z.string().optional() })
    .optional(),
  mcpEra: z.enum(["legacy", "modern"]),
  mcpClientCapabilities: z.record(z.string(), z.unknown()).optional(),
  mcpRequest: z.object({
    id: z.string(),
    sessionId: z.string().optional(),
    meta: z.record(z.string(), z.unknown()).optional(),
  }),
  httpRequest: z.object({ userAgent: z.string().optional() }),
  server: z.object({
    nodeEnv: z.string(),
    publicUrl: z.string(),
    oidcIssuer: z.string(),
    nodeVersion: z.string(),
  }),
});

export type ClientInfo = z.infer<typeof clientInfoSchema>;
