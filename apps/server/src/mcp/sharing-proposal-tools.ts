import { setTimeout } from "node:timers/promises";

import { authorLabel, inQuotes } from "@diorama-server/core/auth/display-names";
import type { Services } from "@diorama-server/core/services";
import type { ProposedAccess } from "@diorama-server/core/sharing/proposal-store";
import { typeId, uuidFromTypeIdSchema } from "@diorama-server/core/type-ids";
import { inputRequired, inputResponse, type ServerContext } from "@modelcontextprotocol/server";

import { listFormat } from "../shared/locale.ts";
import { proposalHash } from "../shared/share-hash.ts";
import {
  agentProposalSchema,
  proposalIdInputSchema,
  proposeSharingInputSchema,
} from "../shared/sharing-proposals.ts";

import type { McpAppsServer } from "./mcp-apps-server.ts";
import type { summariseWith } from "./summaries.ts";
import { failed, guarded, modelOnly, refused, succeeded } from "./tool-results.ts";

const linkOpenedKey = "review";
const approveKey = "approve";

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

const approvalQuestion = (
  { title, url }: { title: string; url: string },
  orgName: string,
  additions: readonly ProposedAccess[],
) => {
  const access = additions.map(({ to, role }) => {
    const recipient =
      to.kind === "email" ? to.email : `everyone at ${inQuotes(authorLabel(orgName))}`;
    return `${recipient} as a ${role}`;
  });
  return `Share ${inQuotes(authorLabel(title))} with ${listFormat.format(access)}? They can also see earlier versions and all comments. ${url}`;
};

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

  const supportedPrompts = () => {
    // oxlint-disable-next-line typescript/no-deprecated -- the only accessor that covers both protocol eras
    const elicitation = server.server.getClientCapabilities()?.elicitation;
    return {
      url: elicitation?.url !== undefined,
      // Clients from before URL prompts declare neither kind.
      form: elicitation !== undefined && (elicitation.form !== undefined || !elicitation.url),
    };
  };

  const askInBrowser = (
    id: string,
    diorama: Parameters<typeof summarise>[0],
    reason: "proposed" | "not-shared-from-chat",
  ) => {
    const proposalId = typeId("spr", id);
    const { title, url } = summarise(diorama);
    const reviewUrl = `${url}${proposalHash(proposalId)}`;
    if (!supportedPrompts().url) {
      return succeeded(agentProposalSchema, {
        proposal_id: proposalId,
        status: "pending",
        message:
          "Nothing is shared yet. Give the user review_url, where they can approve or deny this within 15 minutes. When they say they have, call check_sharing_proposal.",
        review_url: reviewUrl,
      });
    }
    const question = `Share or deny access to ${inQuotes(authorLabel(title))}.`;
    return inputRequired({
      inputRequests: {
        [linkOpenedKey]: inputRequired.elicitUrl({
          message:
            reason === "proposed" ? question : `This couldn’t be shared from the chat. ${question}`,
          url: reviewUrl,
        }),
      },
      requestState: proposalId,
    });
  };

  const answerFromChat = async (
    dioramaId: string,
    id: string,
    action: "accept" | "decline" | "cancel",
  ) => {
    const answered = await (action === "accept"
      ? proposals.approve(dioramaId, id)
      : proposals.deny(dioramaId, id));
    switch (answered.outcome) {
      case "read":
        return answered.status === "approved"
          ? resultOf(id, "approved", "The user approved this.")
          : resultOf(id, answered.status);
      case "needs-browser":
        return askInBrowser(id, answered.diorama, "not-shared-from-chat");
      case "too-many-people":
        return failed("This diorama is already shared with too many people to add these.");
      case "not-found":
      case "forbidden":
        return refused(answered);
      default:
        return answered satisfies never;
    }
  };

  server.registerTool(
    "propose_sharing",
    {
      title: "Propose sharing",
      description:
        "Ask the user to share a diorama they own with people in their organization, or with everyone in it, as viewers or commenters. Call it only when the user asks to share. Nothing is shared until the user approves it, in their browser or in a prompt that this tool shows. It can only add access. To make someone an editor or remove access, give the user share_url from the diorama instead.",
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
      const linkOpened = inputResponse(ctx.mcpReq.inputResponses, linkOpenedKey);
      const state = uuidFromTypeIdSchema("spr").safeParse(ctx.mcpReq.requestState());
      if (linkOpened.kind === "elicit" && state.success) {
        if (linkOpened.action === "accept") {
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

      const approval = inputResponse(ctx.mcpReq.inputResponses, approveKey);
      if (approval.kind === "elicit" && state.success) {
        return answerFromChat(diorama_id, state.data, approval.action);
      }

      const additions: ProposedAccess[] = [
        ...people.map(({ email, role }) => ({ to: { kind: "email" as const, email }, role })),
        ...(everyone === undefined ? [] : [{ to: { kind: "everyone" as const }, role: everyone }]),
      ];
      const proposed = await proposals.propose(diorama_id, additions);
      if (proposed.outcome === "rate-limited") {
        return failed("Too many sharing proposals in the last minute. Wait before you try again.");
      }
      if (proposed.outcome !== "proposed") return refused(proposed);
      const { id, diorama } = proposed;

      if (supportedPrompts().form) {
        const prepared = await proposals.prepareChatPrompt(diorama_id, additions);
        if (prepared.type === "ready") {
          return inputRequired({
            inputRequests: {
              [approveKey]: inputRequired.elicit({
                message: approvalQuestion(summarise(diorama), prepared.orgName, additions),
                requestedSchema: { type: "object", properties: {} },
              }),
            },
            requestState: typeId("spr", id),
          });
        }
      }
      return askInBrowser(id, diorama, "proposed");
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
