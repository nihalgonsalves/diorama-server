import { authorLabel, inQuotes } from "@diorama-server/core/auth/display-names";
import { type GuestRole, guestRoleSchema } from "@diorama-server/core/auth/roles";
import { type Org, sharesWithGuests } from "@diorama-server/core/orgs/org-store";
import type { Services } from "@diorama-server/core/services";
import { emailsIn, type ProposedAccess } from "@diorama-server/core/sharing/proposal-store";
import { typeId, uuidFromTypeIdSchema } from "@diorama-server/core/type-ids";
import { inputRequired, inputResponse, type ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";

import { listFormat } from "../shared/locale.ts";
import { proposalHash } from "../shared/share-hash.ts";
import {
  agentProposalSchema,
  proposalIdInputSchema,
  proposeInvitationsInputSchema,
  proposeSharingInputSchema,
} from "../shared/sharing-proposals.ts";

import type { McpAppsServer } from "./mcp-apps-server.ts";
import type { summariseWith } from "./summaries.ts";
import { failed, guarded, modelOnly, refused, succeeded } from "./tool-results.ts";

const linkOpenedKey = "review";
const approveKey = "approve";

/** Clients commonly stop waiting for a tool after a minute. */
const longestWait = Temporal.Duration.from({ seconds: 45 });

const messages = {
  pending:
    "The user hasn't decided yet, so nothing was shared. When they say they have, call check_sharing_proposal.",
  approved: "The user approved this. They may have left people out or changed the role.",
  denied: "The user denied this, so nothing was shared. Don't propose it again unless they ask.",
  ended:
    "This proposal is no longer open: it expired, was replaced or was decided long ago. Ask the user before you propose it again.",
};

const promptDeclined =
  "The user declined or dismissed the prompt, and nothing is shared. Don't propose it again unless they ask. The proposal stays open in their browser until it expires, so if they say they decided there, call check_sharing_proposal.";

const approvalQuestion = (title: string, orgName: string, additions: readonly ProposedAccess[]) => {
  const recipients = additions.map(({ to }) =>
    to.kind === "email" ? to.email : `everyone at ${inQuotes(authorLabel(orgName))}`,
  );
  return `Share ${inQuotes(authorLabel(title))} with ${listFormat.format(recipients)}? They can also see earlier versions and all comments.`;
};

const invitationQuestion = (title: string, additions: readonly ProposedAccess[]) =>
  `Invite ${listFormat.format(emailsIn(additions))} to ${inQuotes(authorLabel(title))} by email? Anyone with an emailed link can accept it, and see earlier versions and all comments.`;

const approvalFormSchema = z.object({ role: guestRoleSchema.default("viewer") });

const approvalForm = (suggested: GuestRole) => ({
  type: "object" as const,
  properties: {
    role: {
      type: "string" as const,
      title: "Role",
      oneOf: [
        { const: "viewer", title: "Viewer" },
        { const: "commenter", title: "Commenter" },
      ],
      default: suggested,
    },
  },
  required: ["role"],
});

const resultOf = (id: string, status: keyof typeof messages, message = messages[status]) =>
  succeeded(agentProposalSchema, { proposal_id: typeId("spr", id), status, message });

export const registerSharingProposalTools = (
  server: McpAppsServer,
  {
    proposals,
    orgKind,
    summarise,
  }: {
    proposals: ReturnType<Services["proposalsFor"]>;
    orgKind: Org["kind"];
    summarise: ReturnType<typeof summariseWith>;
  },
) => {
  const invitesGuests = sharesWithGuests(orgKind);

  const waitForDecision = async (dioramaId: string, id: string, signal: AbortSignal) => {
    const deadline = AbortSignal.any([
      signal,
      AbortSignal.timeout(longestWait.total("milliseconds")),
    ]);
    const read = await proposals.waitForDecision(dioramaId, id, deadline);
    return read.outcome === "read" ? resultOf(id, read.status) : refused(read);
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
    answer: { action: "accept" | "decline" | "cancel"; content?: unknown },
  ) => {
    const answered = await (answer.action === "accept"
      ? proposals.approve(dioramaId, id, approvalFormSchema.parse(answer.content ?? {}).role)
      : proposals.deny(dioramaId, id));
    switch (answered.outcome) {
      case "shared":
        return resultOf(id, "approved", `The user approved this with the ${answered.role} role.`);
      case "invited":
        return resultOf(
          id,
          "approved",
          `The user approved this with the ${answered.role} role. Some invitations may not arrive. The user can check them in sharing settings, at share_url from the diorama.`,
        );
      case "read":
        return resultOf(id, answered.status);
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

  const propose = guarded(
    "propose_sharing",
    async (
      {
        diorama_id,
        emails,
        everyone = false,
        suggested_role: role,
      }: z.infer<typeof proposeInvitationsInputSchema> & { everyone?: boolean },
      ctx: ServerContext,
    ) => {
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
        return answerFromChat(diorama_id, state.data, approval);
      }

      const additions: ProposedAccess[] = [
        ...emails.map((email) => ({ to: { kind: "email" as const, email }, role })),
        ...(everyone ? [{ to: { kind: "everyone" as const }, role }] : []),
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
                message: invitesGuests
                  ? invitationQuestion(summarise(diorama).title, additions)
                  : approvalQuestion(summarise(diorama).title, prepared.orgName, additions),
                requestedSchema: approvalForm(role),
              }),
            },
            requestState: typeId("spr", id),
          });
        }
      }
      return askInBrowser(id, diorama, "proposed");
    },
  );

  const proposeConfig = {
    title: "Propose sharing",
    outputSchema: agentProposalSchema,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: invitesGuests,
    },
    _meta: { ui: modelOnly },
  };
  if (invitesGuests) {
    server.registerTool(
      "propose_sharing",
      {
        ...proposeConfig,
        description:
          "Ask the user to invite people by email to a diorama they own, as viewers or commenters. Call it only when the user asks to share. No email is sent until the user approves it, in their browser or in a prompt that this tool shows. It can only add access. To remove access, give the user share_url from the diorama instead.",
        inputSchema: proposeInvitationsInputSchema,
      },
      propose,
    );
  } else {
    server.registerTool(
      "propose_sharing",
      {
        ...proposeConfig,
        description:
          "Ask the user to share a diorama they own with people in their organisation, or with everyone in it, as viewers or commenters. Call it only when the user asks to share. Nothing is shared until the user approves it, in their browser or in a prompt that this tool shows. It can only add access. To make someone an editor or remove access, give the user share_url from the diorama instead.",
        inputSchema: proposeSharingInputSchema,
      },
      propose,
    );
  }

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
