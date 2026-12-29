import type { Anchor } from "@diorama-server/protocol/anchors";

import { type DioramaAccess, notFound, type Refusal } from "../auth/authorization.ts";
import type { DioramaAction } from "../auth/diorama-actions.ts";
import type { Principal } from "../auth/principal.ts";
import type { Role } from "../auth/roles.ts";
import type { ChangeFeed } from "../changes/change-feed.ts";
import { watchChanges } from "../changes/watch.ts";
import { dioramaAuthorizer } from "../dioramas/diorama-authorizer.ts";
import type { DioramaForMember, DioramaStore, Contributor } from "../dioramas/diorama-store.ts";
import type { DeliveryScheduler } from "../events/delivery-scheduler.ts";

import type {
  CommentingAgent,
  CommentStore,
  NewComment as CommentToStore,
  StoredComment,
} from "./comment-store.ts";

export const commentRateLimit = { count: 30, per: Temporal.Duration.from({ minutes: 1 }) };

export type CommentResult =
  | { outcome: "created"; id: string }
  | Refusal
  | { outcome: "invalid"; message: string }
  | { outcome: "rate-limited" };

export type CommentThread = StoredComment & { replies: StoredComment[] };

export type DioramaComments = {
  diorama: DioramaForMember;
  role: Role;
  pageContributors: Contributor[];
  threads: CommentThread[];
};

type NewComment = { versionId?: string | undefined; body: string; anchor?: Anchor | undefined };

export type CommentActor = {
  principal: Principal;
  agent?: CommentingAgent | undefined;
  viaApp?: string | undefined;
};

export const createCommentService =
  ({
    dioramas,
    comments,
    changes,
    deliveryScheduler,
  }: {
    dioramas: DioramaStore;
    comments: CommentStore;
    changes: ChangeFeed;
    deliveryScheduler: DeliveryScheduler;
  }) =>
  ({ principal, agent, viaApp }: CommentActor) => {
    const getAllowed = dioramaAuthorizer(dioramas, principal);

    const getComment = async <Action extends DioramaAction>(id: string, action: Action) => {
      const [comment] = await comments.getRefs([id]);
      if (!comment) return notFound;
      const access = await getAllowed(comment.dioramaId, action);
      return access.outcome === "allowed" ? { outcome: "found" as const, comment, access } : access;
    };

    const add = async (
      access: DioramaAccess<"comment">,
      comment: Omit<CommentToStore, "agent" | "viaApp">,
    ): Promise<CommentResult> => {
      const result = await comments.create(
        access,
        { ...comment, agent, viaApp },
        {
          count: commentRateLimit.count,
          since: Temporal.Now.instant().subtract(commentRateLimit.per),
        },
      );
      if (result.outcome === "created") {
        // The comment is saved, and the sweep delivers it if this fails.
        await deliveryScheduler
          .schedule({ kind: "diorama", dioramaId: access.dioramaId })
          .catch(() => undefined);
      }
      return result;
    };

    const create = async (
      dioramaId: string,
      { versionId, body, anchor }: NewComment,
    ): Promise<CommentResult> => {
      const access = await getAllowed(dioramaId, "comment");
      if (access.outcome !== "allowed") return access;
      return add(access, {
        versionId: versionId ?? access.diorama.currentVersion.id,
        threadId: undefined,
        body,
        anchor,
      });
    };

    /** If `dioramaId` is given, the thread must belong to that diorama. */
    const reply = async (
      threadId: string,
      body: string,
      dioramaId?: string,
    ): Promise<CommentResult> => {
      const found = await getComment(threadId, "comment");
      if (found.outcome !== "found") return found;
      const { comment: thread, access } = found;
      if (dioramaId !== undefined && access.dioramaId !== dioramaId) {
        return notFound;
      }
      if (thread.threadId !== undefined) {
        return { outcome: "invalid", message: "Reply to the thread's first comment." };
      }
      return add(access, {
        versionId: thread.versionId,
        threadId: thread.id,
        body,
        anchor: undefined,
      });
    };

    const list = async (
      dioramaId: string,
      filter: { versionId?: string | undefined; unresolvedOnly: boolean },
    ): Promise<DioramaComments | undefined> => {
      const access = await getAllowed(dioramaId, "read_comments");
      if (access.outcome !== "allowed") return undefined;
      const rows = await comments.listForDiorama(access, filter);
      const pageContributors = await dioramas.listContributors(access);
      const replies = Map.groupBy(
        rows.filter((row) => row.threadId !== undefined),
        (row) => row.threadId,
      );
      const threads = rows
        .filter((row) => row.threadId === undefined)
        .map((row) => Object.assign(row, { replies: replies.get(row.id) ?? [] }));
      return { diorama: access.diorama, role: access.role, pageContributors, threads };
    };

    return {
      list,

      /** Lists threads now and on each change. Sends `undefined` once the principal may no longer read them. */
      watch: (
        dioramaId: string,
        {
          onComments,
          onError,
        }: {
          onComments: (listed: DioramaComments | undefined) => void;
          onError: (error: unknown) => void;
        },
      ) =>
        watchChanges({
          changes,
          dioramaId,
          topic: "comments",
          followsAccess: true,
          refresh: async () => {
            onComments(await list(dioramaId, { unresolvedOnly: false }));
          },
          onError,
        }),

      create,

      reply: async (threadId: string, body: string) => reply(threadId, body),

      submit: async (
        dioramaId: string,
        { replyTo, ...comment }: NewComment & { replyTo?: string | undefined },
      ) =>
        replyTo === undefined
          ? create(dioramaId, comment)
          : reply(replyTo, comment.body, dioramaId),

      resolve: async (threadId: string, resolved: boolean) => {
        const found = await getComment(threadId, "resolve_comment");
        return found.outcome === "found"
          ? comments.setResolved(found.access, found.comment.id, resolved)
          : found;
      },

      /** Only a comment's author may delete it. */
      delete: async (id: string) => {
        const found = await getComment(id, "comment");
        return found.outcome === "found" ? comments.delete(found.access, found.comment.id) : found;
      },
    };
  };

export type CommentService = ReturnType<ReturnType<typeof createCommentService>>;
