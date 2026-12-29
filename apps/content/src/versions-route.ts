import type { ChangeFeed } from "@diorama-server/core/changes/change-feed";
import { watchChanges } from "@diorama-server/core/changes/watch";
import type { ContentReader } from "@diorama-server/core/content/content-access";
import { jsonCodec } from "@diorama-server/core/json-codec";
import { typeId } from "@diorama-server/core/type-ids";
import {
  currentVersionEvent,
  currentVersionSchema,
  versionsEndpoint,
} from "@diorama-server/protocol/versions-api";
import type { Context, Hono } from "hono";

import type { DioramaHostEnv } from "./app.ts";
import { streamLatest } from "./event-stream.ts";
import { isSameOrigin } from "./fetch-metadata.ts";
import type { IssuedGrant } from "./grant-cookie.ts";
import type { GrantLimiter } from "./grant-limiter.ts";
import { notFound, refuseHead } from "./serve.ts";

const currentVersionJson = jsonCodec(currentVersionSchema);

/**
 * The diorama's current version, for its page to tell the view framing it. Like page data, only
 * the page itself may ask, with its grant, which is checked again on each change and every minute.
 */
export const addVersionsRoute = (
  host: Hono<DioramaHostEnv>,
  {
    reader,
    changes,
    openStreams,
    grantFor,
  }: {
    reader: ContentReader;
    changes: ChangeFeed;
    openStreams: GrantLimiter;
    grantFor: (c: Context<DioramaHostEnv>) => Promise<IssuedGrant | undefined>;
  },
) => {
  host.get(versionsEndpoint, async (c) => {
    c.header("cache-control", "no-store");
    const headRefused = refuseHead(c);
    if (headRefused) return headRefused;
    if (!isSameOrigin(c)) return notFound(c);
    const grant = await grantFor(c);
    const first = grant && (await reader.currentVersionId(grant, c.env));
    if (!grant || first === undefined) return notFound(c);

    let sent: string | undefined;
    return streamLatest<string>(
      c,
      openStreams,
      grant,
      ({ send, end, fail }) =>
        watchChanges({
          changes,
          dioramaId: c.env.dioramaId,
          topic: "versions",
          followsAccess: true,
          refresh: async () => {
            const current = await reader.currentVersionId(grant, c.env);
            if (current === undefined) end();
            else send(current);
          },
          onError: fail,
        }),
      async (stream, versionId) => {
        if (versionId === sent) return true;
        sent = versionId;
        await stream.writeSSE({
          event: currentVersionEvent,
          data: currentVersionJson.encode({ versionId: typeId("ver", versionId) }),
        });
        return true;
      },
    );
  });
};
