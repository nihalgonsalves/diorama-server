import { uuidFromTypeIdSchema } from "@diorama-server/core/type-ids";
import { getContext } from "hono/context-storage";
import { getCookie } from "hono/cookie";
import type { PageProps } from "waku/router";
import { requestNotFound } from "waku/router/server";
import { z } from "zod";

import { IndexList } from "../../../../browser/index/index-list.tsx";
import { AudienceChip } from "../../../../browser/spaces/audience-chip.tsx";
import { audienceOf } from "../../../../browser/spaces/audience.ts";
import { SpaceCrumbs } from "../../../../browser/spaces/space-crumbs.tsx";
import { SpaceGrid } from "../../../../browser/spaces/space-grid.tsx";
import { withVisibleCharacters } from "../../../../browser/visible-characters.ts";
import { OrgPage } from "../../../../components/org-page.tsx";
import { signedInPageContext } from "../../../../http/page-context.ts";
import { spaceLibraryQuerySchema } from "../../../../shared/library.ts";
import { listLayoutCookie, listLayoutSchema } from "../../../../shared/list-layout.ts";
import { statusStyle } from "../../../../shared/status.ts";

export default async function SpacePage({
  params: { spaceId },
  query,
}: PageProps<"/org/[slug]/spaces/[spaceId]">) {
  const { appName, data, respondWith, ...session } = signedInPageContext();
  const { principal } = session;
  const [listed, org] = await Promise.all([
    data.spaces(session, principal.orgId, "usable"),
    data.orgOf(principal),
  ]);
  const found =
    listed.outcome === "listed" ? listed.list.spaces.find(({ id }) => id === spaceId) : undefined;
  if (listed.outcome === "not-found" || !found) {
    requestNotFound();
    return null;
  }
  const { orgSlug } = principal;
  const space = { id: found.id, name: withVisibleCharacters(found.name) };
  const orgName = withVisibleCharacters(org.name);
  const { data: input } = spaceLibraryQuerySchema.safeParse(
    Object.fromEntries(new URLSearchParams(query)),
  );
  const contents =
    input &&
    (await data.spaceLibrary(principal, uuidFromTypeIdSchema("spc").parse(space.id), input));
  if (contents?.outcome === "not-found") {
    requestNotFound();
    return null;
  }
  if (!contents) respondWith(400);
  return (
    <OrgPage
      title={space.name}
      tags={
        <AudienceChip
          audience={{
            type: found.audience.type,
            name: audienceOf(found.audience, listed.list, orgName).name,
          }}
          orgName={orgName}
        />
      }
      breadcrumb={<SpaceCrumbs appName={appName} orgSlug={orgSlug} title={space.name} />}
    >
      {input && contents ? (
        <IndexList
          orgSlug={orgSlug}
          orgName={orgName}
          scopes={[]}
          space={space}
          search={{
            query: contents.library.query,
            scope: "direct",
            archived: input.archived ?? false,
          }}
          layout={listLayoutSchema.parse(getCookie(getContext(), listLayoutCookie))}
        >
          <SpaceGrid
            orgSlug={orgSlug}
            space={space}
            input={z.encode(spaceLibraryQuerySchema, input)}
            page={input.page ?? 1}
            rendered={{ data: contents.library, at: Temporal.Now.instant().toString() }}
          />
        </IndexList>
      ) : (
        <p className={statusStyle}>Invalid search or page.</p>
      )}
    </OrgPage>
  );
}

export const getConfig = async () => ({ render: "dynamic" }) as const;
