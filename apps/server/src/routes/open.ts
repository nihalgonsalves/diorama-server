import type { ContentAccess } from "@diorama-server/core/content/content-access";
import {
  bindingHashParam,
  bootstrapUrl,
  createContentHosts,
  openDraftRoute,
  openRoute,
  openVersionRoute,
  returnPathParam,
} from "@diorama-server/core/content/content-hosts";
import type { ContentGrantHolder } from "@diorama-server/core/content/content-store";
import { viewerPath } from "@diorama-server/core/orgs/org-paths";
import type { Services } from "@diorama-server/core/services";
import { typeId } from "@diorama-server/core/type-ids";
import { returnPathSchema } from "@diorama-server/protocol/shell";
import { zValidator } from "@hono/zod-validator";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { z } from "zod";

import type { SessionEnv } from "../auth/session.ts";
import type { Config } from "../config.ts";
import {
  dioramaUuidSchema,
  bindingHashSchema,
  draftUuidSchema,
  versionUuidSchema,
} from "../shared/diorama-tools.ts";

const orNotFound = async (result: { success: boolean }, c: Context) =>
  result.success ? undefined : c.notFound();

const paramsSchema = z.object({ dioramaId: dioramaUuidSchema });
const versionParamsSchema = paramsSchema.extend({ versionId: versionUuidSchema });
const draftParamsSchema = paramsSchema.extend({ draftId: draftUuidSchema });
const pagePathSchema = z.object({ [returnPathParam]: z.optional(returnPathSchema) });
const querySchema = pagePathSchema.extend({ [bindingHashParam]: bindingHashSchema.optional() });

export const createOpenRoutes = ({
  config,
  requireSession,
  contentAccess,
  dioramasFor,
}: {
  config: Config;
  requireSession: MiddlewareHandler<SessionEnv>;
  contentAccess: ContentAccess;
  dioramasFor: Services["dioramasFor"];
}) => {
  const hosts = createContentHosts(config);

  const routes = new Hono<SessionEnv>();

  /**
   * A host that opens at top level sends people here to sign in. Only the browser holding the
   * binding secret the host gave it can redeem the bootstrap this mints, so a link here can't sign
   * anyone in to someone else's grant. Links in the app have no binding, so they go to the host first.
   */
  const openThroughHost = async (
    c: Context<SessionEnv>,
    query: z.infer<typeof querySchema>,
    origin: string,
    begin: (opening: {
      heldBy: ContentGrantHolder;
      bindingHash: string;
    }) => Promise<{ token: string } | undefined>,
  ) => {
    const bindingHash = query[bindingHashParam];
    if (bindingHash === undefined) return c.redirect(origin, 303);
    const begun = await begin({
      heldBy: { kind: "session", sessionIdHash: c.var.sessionIdHash },
      bindingHash,
    });
    if (!begun) return c.notFound();
    c.header("cache-control", "no-store");
    return c.redirect(bootstrapUrl(origin, begun.token, query[returnPathParam]), 303);
  };

  routes.get(
    openRoute,
    requireSession,
    zValidator("param", paramsSchema, orNotFound),
    zValidator("query", querySchema, orNotFound),
    async (c) => {
      const diorama = c.req.valid("param");
      const origin = hosts.dioramaOrigin(diorama.dioramaId);
      return openThroughHost(c, c.req.valid("query"), origin, async (opening) =>
        contentAccess.beginOpening(c.var.principal, { ...diorama, ...opening }),
      );
    },
  );

  routes.get(
    openDraftRoute,
    requireSession,
    zValidator("param", draftParamsSchema, orNotFound),
    zValidator("query", querySchema, orNotFound),
    async (c) => {
      const draft = c.req.valid("param");
      return openThroughHost(c, c.req.valid("query"), hosts.draftOrigin(draft), async (opening) =>
        contentAccess.beginOpeningDraft(c.var.principal, { ...draft, ...opening }),
      );
    },
  );

  routes.get(
    openVersionRoute,
    requireSession,
    zValidator("param", versionParamsSchema, orNotFound),
    zValidator("query", pagePathSchema, orNotFound),
    async (c) => {
      const { dioramaId, versionId } = c.req.valid("param");
      const { [returnPathParam]: pagePath } = c.req.valid("query");
      const dioramas = dioramasFor(c.var.principal);
      const diorama = (await dioramas.get(dioramaId)) ?? (await dioramas.getDeleted(dioramaId));
      if (!diorama) return c.notFound();
      c.header("cache-control", "no-store");
      return c.redirect(
        viewerPath(diorama.orgSlug, typeId("dio", dioramaId), typeId("ver", versionId), pagePath),
        303,
      );
    },
  );

  return routes;
};
