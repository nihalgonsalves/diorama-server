import type { Refusal } from "@diorama-server/core/auth/authorization";
import type { OrgMember } from "@diorama-server/core/auth/principal";
import { forbiddenMessage } from "@diorama-server/core/auth/refusal-messages";
import type { Services } from "@diorama-server/core/services";
import { typeId } from "@diorama-server/core/type-ids";
import { implement } from "@orpc/server";

import type { Config } from "./config.ts";
import { spaceListFor } from "./mcp/space-list.ts";
import { authorshipFor, commentListFor, summariseWith, versionListFor } from "./mcp/summaries.ts";
import { viewContract } from "./shared/api.ts";

type ViewRouterDependencies = {
  config: Config;
  dioramasFor: Services["dioramasFor"];
  commentsFor: Services["commentsFor"];
  sharingFor: Services["sharingFor"];
  spacesFor: Services["spacesFor"];
};

type ViewContext = {
  principal: OrgMember;
  /** The app that acts for the principal, unless they use their browser session. */
  app?: { name: string; sharesFromChat: boolean };
};

const mustMoveInBrowser = ({ app }: ViewContext) => app?.sharesFromChat === false;

type RefusalErrors = {
  NOT_FOUND: () => Error;
  FORBIDDEN: (options: { message: string }) => Error;
};

export const refusalError = (errors: RefusalErrors, refusal: Refusal) =>
  refusal.outcome === "forbidden"
    ? errors.FORBIDDEN({ message: forbiddenMessage(refusal) })
    : errors.NOT_FOUND();

/** The procedures the shell and the MCP Apps view share, acting as `principal`. */
export const createViewRouter = ({
  config,
  dioramasFor,
  commentsFor,
  sharingFor,
  spacesFor,
}: ViewRouterDependencies) => {
  const api = implement(viewContract).$context<ViewContext>();
  const dioramas = api.dioramas.use(async ({ context, next }) =>
    next({
      context: {
        dioramas: dioramasFor(context.principal),
        summarise: summariseWith(config, context.principal),
      },
    }),
  );
  const comments = api.comments.use(async ({ context, next }) =>
    next({
      context: {
        comments: commentsFor({ principal: context.principal, viaApp: context.app?.name }),
      },
    }),
  );

  return api.router({
    dioramas: {
      versions: dioramas.versions.handler(async ({ context, input, errors }) => {
        const viewed = await context.dioramas.view(input.diorama_id);
        if (!viewed) throw errors.NOT_FOUND();
        return versionListFor(context.principal, viewed);
      }),
      pageAuthorship: dioramas.pageAuthorship.handler(async ({ context, input, errors }) => {
        const contributors = await context.dioramas.pageContributors(input.diorama_id);
        if (!contributors) throw errors.NOT_FOUND();
        return authorshipFor(context.principal, contributors);
      }),
      remove: dioramas.remove.handler(async ({ context, input, errors }) => {
        const deleted = await context.dioramas.delete(input.diorama_id);
        if (deleted.outcome !== "deleted") throw refusalError(errors, deleted);
      }),
      restore: dioramas.restore.handler(async ({ context, input, errors }) => {
        const restored = await context.dioramas.restore(input.diorama_id);
        if (restored.outcome !== "restored") throw refusalError(errors, restored);
      }),
      pin: dioramas.pin.handler(async ({ context, input, errors }) => {
        const changed = await context.dioramas.setPinned(input.diorama_id, input.pinned);
        if (changed.outcome !== "changed") throw refusalError(errors, changed);
      }),
      setArchived: dioramas.setArchived.handler(async ({ context, input, errors }) => {
        const changed = await context.dioramas.setArchived(input.diorama_id, input.archived);
        if (changed.outcome !== "changed") throw refusalError(errors, changed);
      }),
      duplicate: dioramas.duplicate.handler(async ({ context, input, errors }) => {
        const { diorama_id: dioramaId, version_id: versionId, ...details } = input;
        const copied = await context.dioramas.duplicate({ dioramaId, versionId, details });
        if (copied.outcome === "invalid") throw errors.BAD_REQUEST({ message: copied.message });
        if (copied.outcome === "conflict") throw errors.BAD_REQUEST();
        if (copied.outcome !== "published") throw refusalError(errors, copied);
        return { diorama: context.summarise(copied.diorama) };
      }),
      updateDetails: dioramas.updateDetails.handler(async ({ context, input, errors }) => {
        const { diorama_id: dioramaId, thumbnail, ...details } = input;
        const updated = await context.dioramas.updateDetails({
          dioramaId,
          ...details,
          thumbnail:
            thumbnail?.type === "replace"
              ? { type: thumbnail.type, jpeg: Uint8Array.fromBase64(thumbnail.jpeg) }
              : thumbnail,
        });
        if (updated.outcome === "conflict") throw errors.CONFLICT();
        if (updated.outcome === "invalid") throw errors.BAD_REQUEST({ message: updated.message });
        if (updated.outcome !== "published") throw refusalError(errors, updated);
        return { diorama: context.summarise(updated.diorama) };
      }),
    },
    comments: {
      list: comments.list.handler(async ({ context, input, errors }) => {
        const listed = await context.comments.list(input.diorama_id, { unresolvedOnly: false });
        if (!listed) throw errors.NOT_FOUND();
        return commentListFor(context.principal, listed);
      }),
      add: comments.add.handler(async ({ context, input, errors }) => {
        const result = await context.comments.submit(input.diorama_id, {
          versionId: input.version_id,
          body: input.body,
          anchor: input.anchor,
          replyTo: input.reply_to,
        });
        if (result.outcome === "created") return { comment_id: typeId("cmt", result.id) };
        if (result.outcome === "rate-limited") throw errors.TOO_MANY_REQUESTS();
        if (result.outcome === "invalid") throw errors.BAD_REQUEST({ message: result.message });
        throw refusalError(errors, result);
      }),
      resolve: comments.resolve.handler(async ({ context, input, errors }) => {
        const changed = await context.comments.resolve(input.comment_id, input.resolved);
        if (changed.outcome !== "changed") throw refusalError(errors, changed);
      }),
      remove: comments.remove.handler(async ({ context, input, errors }) => {
        const deleted = await context.comments.delete(input.comment_id);
        if (deleted.outcome !== "deleted") throw refusalError(errors, deleted);
      }),
    },
    moving: {
      destinations: api.moving.destinations.handler(async ({ context, input, errors }) => {
        if (mustMoveInBrowser(context)) throw errors.NEEDS_BROWSER();
        const { principal } = context;
        const movable = await sharingFor(principal).getMovable(input.diorama_id);
        if (movable.outcome !== "movable") throw refusalError(errors, movable);
        const session = { principal, orgRole: "member" as const };
        const listed = await spacesFor(session, principal.orgId).list("usable");
        if (listed.outcome === "not-found") throw errors.NOT_FOUND();
        const { owner } = movable.diorama;
        return {
          ...spaceListFor(listed),
          org_name: listed.org.name,
          current_space_id: owner.type === "space" ? typeId("spc", owner.spaceId) : undefined,
        };
      }),
      move: api.moving.move.handler(async ({ context, input, errors }) => {
        if (mustMoveInBrowser(context)) throw errors.NEEDS_BROWSER();
        const { diorama_id: dioramaId, to } = input;
        const moved = await sharingFor(context.principal).move(
          dioramaId,
          to.type === "space" ? { type: to.type, spaceId: to.space_id } : to,
        );
        if (moved.outcome === "space-not-usable") throw errors.SPACE_NOT_USABLE();
        if (moved.outcome !== "moved") throw refusalError(errors, moved);
      }),
    },
  });
};

export type ViewRouter = ReturnType<typeof createViewRouter>;
