import { z } from "zod";

const audienceAtTheTimeSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("group"), name: z.string() }),
  z.object({ type: z.literal("everyone") }),
]);

/** Names are copies, so that renaming something doesn't change what the log says about the past. */
const orgEventDetailSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("space-created"),
    spaceId: z.uuid(),
    name: z.string(),
    audience: audienceAtTheTimeSchema,
  }),
  z.object({
    type: z.literal("space-renamed"),
    spaceId: z.uuid(),
    from: z.string(),
    to: z.string(),
  }),
  z.object({
    type: z.literal("space-audience-changed"),
    spaceId: z.uuid(),
    name: z.string(),
    from: audienceAtTheTimeSchema,
    to: audienceAtTheTimeSchema,
    actorGainedAccess: z.boolean(),
  }),
]);

export type AudienceAtTheTime = z.infer<typeof audienceAtTheTimeSchema>;

export type OrgEventDetail = z.infer<typeof orgEventDetailSchema>;

export type OrgEvent = {
  id: string;
  actor: { id: string; name: string | undefined; email: string | undefined } | undefined;
  createdAt: Temporal.Instant;
  detail: OrgEventDetail;
};

export const orgEventFromRow = ({
  id,
  actorId,
  actorName,
  actorEmail,
  createdAt,
  detail,
}: {
  id: string;
  actorId: string | null;
  actorName: string | null;
  actorEmail: string | null;
  createdAt: Temporal.Instant;
  detail: unknown;
}): OrgEvent => ({
  id,
  actor:
    actorId === null
      ? undefined
      : { id: actorId, name: actorName ?? undefined, email: actorEmail ?? undefined },
  createdAt,
  detail: orgEventDetailSchema.parse(detail),
});
