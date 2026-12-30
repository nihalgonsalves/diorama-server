import { setTimeout } from "node:timers/promises";

import { authorLabel, inQuotes } from "@diorama-server/core/auth/display-names";
import type { Services } from "@diorama-server/core/services";
import { typeId, uuidFromTypeIdSchema } from "@diorama-server/core/type-ids";
import { inputRequired, inputResponse, type ServerContext } from "@modelcontextprotocol/server";

import { proposalHash } from "../shared/share-hash.ts";
import {
  agentProposalSchema,
  proposalIdInputSchema,
  proposeSharingInputSchema,
} from "../shared/sharing-proposals.ts";

import type { McpAppsServer } from "./mcp-apps-server.ts";
import type { summariseWith } from "./summaries.ts";
import { failed, guarded, modelOnly, refused, succeeded } from "./tool-results.ts";

const reviewKey = "review";

/** Clients commonly stop waiting for a tool after a minute. */
const longestWait = Temporal.Duration.from({ seconds: 45 });
const checkEvery = Temporal.Duration.from({ seconds: 1 });

const messages = {
  pending:
    "The user hasn't decided yet, so nothing was shared. When they say they have, call check_sharing_proposal.",
  approved: "The user approved this. They may have left out some of the people.",
  denied: "The user denied this, so nothing was shared. Don't propose it again unless they ask.",
  ended:
    "This proposal is no longer open: it expired, was replaced or was decided long ago. Ask the user before you propose it again.",
};

const promptDeclined =
  "The user declined or dismissed the prompt, and nothing is shared. Don't propose it again unless they ask. The proposal stays open in their browser until it expires, so if they say they decided there, call check_sharing_proposal.";

const resultOf = (id: string, status: keyof typeof messages, message = messages[status]) =>
  succeeded(agentProposalSchema, { proposal_id: typeId("spr", id), status, message });

export const registerSharingProposalTools = (
  server: McpAppsServer,
  {
    proposals,
    summarise,
  }: {
    proposals: ReturnType<Services["proposalsFor"]>;
    summarise: ReturnType<typeof summariseWith>;
  },
) => {
  const waitForDecision = async (dioramaId: string, id: string, signal: AbortSignal) => {
    const deadline = AbortSignal.any([
      signal,
      AbortSignal.timeout(longestWait.total("milliseconds")),
    ]);
    for (;;) {
      // oxlint-disable-next-line no-await-in-loop -- polls until the user decides
      const read = await proposals.statusOf(dioramaId, id);
      if (read.outcome !== "read") return refused(read);
      if (read.status !== "pending" || deadline.aborted) return resultOf(id, read.status);
      // oxlint-disable-next-line no-await-in-loop -- as above
      await setTimeout(checkEvery.total("milliseconds"));
    }
  };

  server.registerTool(
    "propose_sharing",
    {
      title: "Propose sharing",
      description:
        "Ask the user to share a diorama they own with people in their organization, or with everyone in it, as viewers or commenters. Call it only when the user asks to share. It shares nothing itself: the user approves or denies it in their browser. It can only add access. To make someone an editor or remove access, give the user share_url from the diorama instead.",
      inputSchema: proposeSharingInputSchema,
      outputSchema: agentProposalSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      _meta: { ui: modelOnly },
    },
    guarded("propose_sharing", async ({ diorama_id, people, everyone }, ctx: ServerContext) => {
      const review = inputResponse(ctx.mcpReq.inputResponses, reviewKey);
      const state = uuidFromTypeIdSchema("spr").safeParse(ctx.mcpReq.requestState());
      if (review.kind === "elicit" && state.success) {
        if (review.action === "accept") {
          return waitForDecision(diorama_id, state.data, ctx.mcpReq.signal);
        }
        const read = await proposals.statusOf(diorama_id, state.data);
        if (read.outcome !== "read") return refused(read);
        return resultOf(
          state.data,
          read.status,
          read.status === "pending" ? promptDeclined : undefined,
        );
      }

      const proposed = await proposals.propose(diorama_id, [
        ...people.map(({ email, role }) => ({ to: { kind: "email" as const, email }, role })),
        ...(everyone === undefined ? [] : [{ to: { kind: "everyone" as const }, role: everyone }]),
      ]);
      if (proposed.outcome === "rate-limited") {
        return failed("Too many sharing proposals in the last minute. Wait before you try again.");
      }
      if (proposed.outcome !== "proposed") return refused(proposed);
      const proposalId = typeId("spr", proposed.id);
      const { title, url } = summarise(proposed.diorama);
      const reviewUrl = `${url}${proposalHash(proposalId)}`;

      // oxlint-disable-next-line typescript/no-deprecated -- the only accessor that covers both protocol eras
      if (!server.server.getClientCapabilities()?.elicitation?.url) {
        return succeeded(agentProposalSchema, {
          proposal_id: proposalId,
          status: "pending",
          message:
            "Nothing is shared yet. Give the user review_url, where they can approve or deny this within 15 minutes. When they say they have, call check_sharing_proposal.",
          review_url: reviewUrl,
        });
      }
      return inputRequired({
        inputRequests: {
          [reviewKey]: inputRequired.elicitUrl({
            message: `Share or deny access to ${inQuotes(authorLabel(title))}.`,
            url: reviewUrl,
          }),
        },
        requestState: proposalId,
      });
    }),
  );

  server.registerTool(
    "check_sharing_proposal",
    {
      title: "Check sharing proposal",
      description: "Whether the user approved or denied what propose_sharing asked for.",
      inputSchema: proposalIdInputSchema,
      outputSchema: agentProposalSchema,
      annotations: { readOnlyHint: true, openWorldHint: false },
      _meta: { ui: modelOnly },
    },
    guarded("check_sharing_proposal", async ({ diorama_id, proposal_id }) => {
      const read = await proposals.statusOf(diorama_id, proposal_id);
      return read.outcome === "read" ? resultOf(proposal_id, read.status) : refused(read);
    }),
  );
};
