import type { OrgMember } from "@diorama-server/core/auth/principal";
import type { CommentEvent } from "@diorama-server/core/events/comment-event-store";
import type { WebhookPorts } from "@diorama-server/core/events/webhook-deliveries";
import { jsonCodec } from "@diorama-server/core/json-codec";
import { viewerPath } from "@diorama-server/core/orgs/org-paths";
import { typeId, typeIdSchema } from "@diorama-server/core/type-ids";
import { z } from "zod";

/** https://github.com/modelcontextprotocol/ext-events/blob/main/specification/beta/events/events.mdx */
export const eventsExtension = "io.modelcontextprotocol/events";

export const commentCreated = "comment.created";

export const eventErrorCodes = {
  notFound: -32_023,
  forbidden: -32_024,
  resourceExhausted: -32_025,
  callbackEndpoint: -32_027,
} as const;

/** Has no comment text, so that the text reaches an agent only through `list_comments`, fenced and labelled with its author. */
export const commentCreatedPayloadSchema = z.object({
  diorama_id: typeIdSchema("dio"),
  comment_id: typeIdSchema("cmt"),
  thread_id: typeIdSchema("cmt").describe("The thread's first comment, which can be this one"),
  version_id: typeIdSchema("ver"),
  from: z
    .enum(["you", "your_agent", "someone_else"])
    .describe(
      "`you`: written by the person whose connection this is. `your_agent`: written by one of their other agents. `someone_else`: written by another person or their agent.",
    ),
  diorama_url: z.url(),
});

export const cursorCodec = z.codec(z.string().regex(/^\d{1,9}$/), z.int(), {
  decode: Number,
  encode: String,
});

export const eventOccurrenceSchema = z.object({
  eventId: z.string(),
  name: z.literal(commentCreated),
  timestamp: z.iso.datetime(),
  data: commentCreatedPayloadSchema,
  cursor: z.string().optional(),
});

type EventOccurrence = z.infer<typeof eventOccurrenceSchema>;

const authorOf = (principal: Pick<OrgMember, "id">, { authorId, byAgent }: CommentEvent) => {
  if (authorId !== principal.id) return "someone_else";
  return byAgent ? "your_agent" : "you";
};

export const occurrenceFor = (
  { publicUrl }: { publicUrl: URL },
  principal: Pick<OrgMember, "id" | "orgSlug">,
  event: CommentEvent,
): EventOccurrence => {
  const dioramaId = typeId("dio", event.dioramaId);
  const commentId = typeId("cmt", event.commentId);
  return {
    eventId: commentId,
    name: commentCreated,
    timestamp: event.createdAt.toString(),
    data: {
      diorama_id: dioramaId,
      comment_id: commentId,
      thread_id: typeId("cmt", event.threadId ?? event.commentId),
      version_id: typeId("ver", event.versionId),
      from: authorOf(principal, event),
      diorama_url: new URL(viewerPath(principal.orgSlug, dioramaId), publicUrl).href,
    },
  };
};

export const accessEnded = {
  code: eventErrorCodes.forbidden,
  message: "Forbidden",
  data: { reason: "Access ended" },
};

const occurrenceJson = jsonCodec(eventOccurrenceSchema);

export const webhookBodies = (config: { publicUrl: URL }): WebhookPorts["bodies"] => ({
  // Deliveries go one at a time, so everything up to this event is done once it's accepted.
  event: (principal, event) =>
    occurrenceJson.encode({
      ...occurrenceFor(config, principal, event),
      cursor: cursorCodec.encode(event.seq),
    }),
  accessEnded: () => JSON.stringify({ type: "terminated", error: accessEnded }),
  verification: (challenge) => JSON.stringify({ type: "verification", challenge }),
});
