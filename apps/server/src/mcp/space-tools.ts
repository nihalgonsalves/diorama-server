import { authorLabel, inQuotes } from "@diorama-server/core/auth/display-names";
import type { OrgMember } from "@diorama-server/core/auth/principal";
import type { DioramaForMember } from "@diorama-server/core/dioramas/diorama-store";
import { spacePath, spacesPath } from "@diorama-server/core/orgs/org-paths";
import type { Services } from "@diorama-server/core/services";
import { typeId } from "@diorama-server/core/type-ids";
import { inputRequired, inputResponse, type ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";

import type { Config } from "../config.ts";
import { spaceUuidSchema } from "../shared/diorama-tools.ts";
import {
  linkedSpaceListSchema,
  moveDioramaInputSchema,
  moveDioramaOutputSchema,
} from "../shared/moving.ts";
import { moveHash } from "../shared/share-hash.ts";
import type { SpaceList } from "../shared/spaces.ts";

import { appUrl } from "./app-url.ts";
import type { McpAppsServer } from "./mcp-apps-server.ts";
import { spaceListFor } from "./space-list.ts";
import type { summariseWith } from "./summaries.ts";
import {
  failed,
  guarded,
  modelOnly,
  refused,
  spaceNotFound,
  succeeded,
  supportedPrompts,
} from "./tool-results.ts";

const chooseKey = "choose";

const chosenSchema = z.object({ space_id: spaceUuidSchema });

const moveQuestion = (title: string) =>
  `Move ${inQuotes(authorLabel(title))} to a space? Everyone who can use the space can open, edit, move and delete it, and read page data limited to owners. Everyone else loses access, and its sharing ends.`;

const spaceForm = (
  { spaces, groups }: SpaceList,
  orgName: string,
  suggested: string | undefined,
) => ({
  type: "object" as const,
  properties: {
    space_id: {
      type: "string" as const,
      title: "Space",
      oneOf: spaces.map(({ id, name, audience }) => {
        const audienceName =
          audience.type === "group"
            ? `group: ${authorLabel(groups.find((group) => group.id === audience.group_id)?.name ?? "")}`
            : `everyone in ${authorLabel(orgName)}`;
        return { const: id, title: `${authorLabel(name)} (${audienceName})` };
      }),
      ...(suggested === undefined ? {} : { default: suggested }),
    },
  },
  required: ["space_id"],
});

export const registerSpaceTools = (
  server: McpAppsServer,
  {
    config,
    principal,
    sharing,
    spaces,
    sharesFromChat,
    summarise,
  }: {
    config: Config;
    principal: OrgMember;
    sharing: Pick<ReturnType<Services["sharingFor"]>, "getMovable" | "move">;
    spaces: Pick<ReturnType<Services["spacesFor"]>, "list">;
    sharesFromChat: boolean;
    summarise: ReturnType<typeof summariseWith>;
  },
) => {
  const withUrl = (space: SpaceList["spaces"][number]) => ({
    ...space,
    url: appUrl(config, spacePath(principal.orgSlug, space.id)),
  });
  const spacesUrl = appUrl(config, spacesPath(principal.orgSlug));

  server.registerTool(
    "list_spaces",
    {
      title: "List spaces",
      description:
        "List the spaces that the user can use. A space owns dioramas, and everyone who can use the space can edit, move and delete them. To list a space's dioramas, give its id to list_dioramas as space_id. The user creates and changes spaces in their browser, at spaces_url.",
      outputSchema: linkedSpaceListSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      // The view calls it too.
    },
    guarded("list_spaces", async () => {
      const listed = await spaces.list("usable");
      if (listed.outcome !== "listed") return failed("This organisation has no spaces.");
      const list = spaceListFor(listed);
      return succeeded(linkedSpaceListSchema, {
        ...list,
        org_name: listed.org.name,
        spaces: list.spaces.map(withUrl),
        spaces_url: spacesUrl,
      });
    }),
  );

  const moveInBrowser = (diorama: DioramaForMember) =>
    succeeded(moveDioramaOutputSchema, {
      status: "not-moved",
      message:
        "Nothing was moved. Give the user move_url, where they can choose the space and move it.",
      move_url: `${summarise(diorama).url}${moveHash}`,
    });

  server.registerTool(
    "move_diorama",
    {
      title: "Move diorama",
      description:
        "Ask the user to move a diorama to a space. Call it only when the user asks to move it. Nothing moves until the user chooses the space, in a prompt that this tool shows or in their browser. Everyone who can use the space can then edit, move and delete the diorama, and its sharing ends. To move it to their own library, the user opens its move_url.",
      inputSchema: moveDioramaInputSchema,
      outputSchema: moveDioramaOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
      _meta: { ui: modelOnly },
    },
    guarded(
      "move_diorama",
      async (
        { diorama_id, space_id }: z.infer<typeof moveDioramaInputSchema>,
        ctx: ServerContext,
      ) => {
        const answer = inputResponse(ctx.mcpReq.inputResponses, chooseKey);
        if (answer.kind === "elicit" && sharesFromChat) {
          if (answer.action !== "accept") {
            return succeeded(moveDioramaOutputSchema, {
              status: "not-moved",
              message:
                "The user declined or dismissed the prompt, so nothing was moved. Don't ask again unless they want to.",
            });
          }
          const chosen = chosenSchema.safeParse(answer.content);
          if (!chosen.success) return failed("The user didn't choose a space. Nothing was moved.");
          const { space_id: chosenId } = chosen.data;
          const moved = await sharing.move(diorama_id, { type: "space", spaceId: chosenId });
          if (moved.outcome === "space-not-usable") {
            return failed("The user can no longer use that space. Nothing was moved.");
          }
          if (moved.outcome !== "moved") return refused(moved);
          return succeeded(moveDioramaOutputSchema, {
            status: "moved",
            message:
              "The user chose this space, and the diorama is now in it. Its link still works.",
            space_id: typeId("spc", chosenId),
          });
        }

        const movable = await sharing.getMovable(diorama_id);
        if (movable.outcome !== "movable") return refused(movable);
        const { diorama } = movable;
        if (!sharesFromChat) return moveInBrowser(diorama);
        const listed = await spaces.list("usable");
        if (listed.outcome !== "listed") return refused(listed);
        const list = spaceListFor(listed);
        const suggested = space_id === undefined ? undefined : typeId("spc", space_id);
        if (suggested !== undefined && !list.spaces.some(({ id }) => id === suggested)) {
          return spaceNotFound();
        }
        if (list.spaces.length === 0) {
          return failed(`The user can't use any spaces yet. They can create one at ${spacesUrl}`);
        }
        if (!supportedPrompts(server).form) return moveInBrowser(diorama);
        return inputRequired({
          inputRequests: {
            [chooseKey]: inputRequired.elicit({
              message: moveQuestion(summarise(diorama).title),
              requestedSchema: spaceForm(list, listed.org.name, suggested),
            }),
          },
        });
      },
    ),
  );
};
