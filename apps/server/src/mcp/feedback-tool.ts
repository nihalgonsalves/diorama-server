import { authorLabel, displayName, onOneLine } from "@diorama-server/core/auth/display-names";
import {
  type ClientCapability,
  clientCapabilityNames,
  type FeedbackReport,
  keepFeedbackDetailsFor,
} from "@diorama-server/core/feedback/feedback-store";
import type { Org } from "@diorama-server/core/orgs/org-store";
import type { Services } from "@diorama-server/core/services";
import { typeId, uuidFromTypeIdSchema } from "@diorama-server/core/type-ids";
import { getUiCapability } from "@modelcontextprotocol/ext-apps/server";
import { inputRequired, inputResponse, type ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";

import { splitLongBlanks, withVisibleCharacters } from "../browser/visible-characters.ts";
import {
  feedbackAnswerSchema,
  maxNoteLength,
  maxUserAgentLength,
  submitFeedbackInputSchema,
  submitFeedbackOutputSchema,
  submitViewFeedbackInputSchema,
  submitViewFeedbackOutputSchema,
  viewFeedbackStatusSchema,
} from "../shared/feedback.ts";
import { daysOf } from "../shared/locale.ts";
import { version } from "../shared/version.ts";

import type { McpAppsServer } from "./mcp-apps-server.ts";
import { appOnly, guarded, modelOnly, succeeded, supportedPrompts } from "./tool-results.ts";

const toolName = "submit_server_feedback";
const shareDetailsKey = "share-details";

const messages = {
  sent: "The report was sent. Carry on with the user's task.",
  "sent-with-details": "The report was sent, and the user shared the details with it.",
  "sent-without-details":
    "The report was sent without the personal details, which were discarded. Don't send them again.",
};

const resultOf = (status: keyof typeof messages, message = messages[status]) =>
  succeeded(submitFeedbackOutputSchema, { status, message });

const notSent = (message: string) =>
  succeeded(submitFeedbackOutputSchema, { status: "not-sent", message });

const clientDetailsOf = (mcpServer: McpAppsServer) => {
  const { server } = mcpServer;
  // oxlint-disable-next-line typescript/no-deprecated -- the only accessor that covers both protocol eras
  const capabilities = server.getClientCapabilities();
  const prompts = supportedPrompts(mcpServer);
  const declares: Record<ClientCapability, boolean> = {
    "mcp-apps": getUiCapability(capabilities) !== undefined,
    "form-prompts": prompts.form,
    "url-prompts": prompts.url,
    sampling: capabilities?.sampling !== undefined,
    roots: capabilities?.roots !== undefined,
  };
  return {
    // oxlint-disable-next-line typescript/no-deprecated -- the only accessor that covers both protocol eras
    clientVersion: displayName(server.getClientVersion()?.version ?? null),
    clientCapabilities: capabilities
      ? clientCapabilityNames.filter((name) => declares[name])
      : null,
  };
};

/** An app's name keeps its case, even at the start of a sentence. */
const readersIn = (org: Org, appName: string) => {
  if (org.kind === "personal") return { name: appName, atStart: appName };
  const orgName = authorLabel(org.name);
  return { name: `the admins of ${orgName}`, atStart: `The admins of ${orgName}` };
};

type Readers = ReturnType<typeof readersIn>;

const withVisibleBlanks = (text: string) =>
  splitLongBlanks(text)
    .map((part) =>
      part.blanks === undefined
        ? withVisibleCharacters(part.text)
        : `\n[${part.blanks} spaces or line breaks]\n`,
    )
    .join("");

const shareQuestion = (readers: Readers, details: string) =>
  [
    `Share personal details with ${readers.name}?`,
    `${readers.atStart} will see the details below, your name, your email, and your app’s user agent. The details and any note are deleted after ${daysOf(keepFeedbackDetailsFor)}, and the report then no longer shows who you are. A basic report without them was already sent.`,
    "Details written by the agent:",
    "---",
    withVisibleBlanks(details),
  ].join("\n\n");

const shareForm = (readers: Readers) => ({
  type: "object" as const,
  properties: {
    note: {
      type: "string" as const,
      title: "Anything to add?",
      description: `${readers.atStart} will see this with your name.`,
      maxLength: maxNoteLength,
    },
  },
});

export const registerFeedbackTools = (
  server: McpAppsServer,
  {
    appName,
    org,
    sendsFeedback,
    clientName,
    userAgent,
    feedback,
  }: {
    appName: string;
    org: Org;
    sendsFeedback: boolean;
    clientName: () => Promise<string | null>;
    userAgent: string | null;
    feedback: ReturnType<Services["feedbackFor"]>;
  },
) => {
  const readers = readersIn(org, appName);
  const submit = async (report: FeedbackReport) =>
    feedback.submit({
      serverVersion: version,
      clientName: await clientName(),
      ...clientDetailsOf(server),
      report,
    });

  server.registerTool(
    toolName,
    {
      title: "Report a problem with this server",
      description:
        "Report a problem with this server or its tools to the people who run it: something missing, broken, or confusing, or an idea. Call it when that got in the way of your task, even if you found a workaround, and once for each problem. It isn't for feedback on a diorama: use comments for that. Nor is it for problems in a page's own code, or with other servers. The report is stored without the user's name or account, and sent without asking them, so the summary must never hold names, email addresses, URLs, ids, file contents, or anything from their dioramas or messages. Put those in personal_details, and only if they're needed. Where the client can ask, the user decides whether to share them.",
      inputSchema: submitFeedbackInputSchema,
      outputSchema: submitFeedbackOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      _meta: { ui: modelOnly },
    },
    guarded(
      toolName,
      async (
        {
          kind,
          summary,
          impact,
          tool,
          personal_details: details = "",
        }: z.infer<typeof submitFeedbackInputSchema>,
        ctx: ServerContext,
      ) => {
        if (!sendsFeedback) {
          return notSent(
            "The user has turned off feedback for this app. Don't try again or ask them to turn it on.",
          );
        }

        const { inputResponses } = ctx.mcpReq;
        const requestState = ctx.mcpReq.requestState();
        if (requestState !== undefined || inputResponses?.[shareDetailsKey] !== undefined) {
          const sentReport = uuidFromTypeIdSchema("fbk").safeParse(requestState);
          const answer = inputResponse(inputResponses, shareDetailsKey);
          if (
            !sentReport.success ||
            answer.kind !== "elicit" ||
            answer.action !== "accept" ||
            details === ""
          ) {
            return resultOf("sent-without-details");
          }
          const parsed = feedbackAnswerSchema.safeParse(answer.content ?? {});
          if (!parsed.success) {
            return resultOf(
              "sent-without-details",
              "The user's answer couldn't be read, so the report was sent without the personal details. Don't send them again.",
            );
          }
          const attached = await feedback.attachDetails(sentReport.data, {
            details,
            note: parsed.data.note || null,
            userAgent:
              userAgent === null ? null : onOneLine(userAgent).slice(0, maxUserAgentLength),
          });
          return attached === "report-missing"
            ? notSent(
                "The report no longer exists, so the details were discarded. Don't try again.",
              )
            : resultOf("sent-with-details");
        }

        const submitted = await submit({
          type: "agent",
          kind,
          summary,
          impact,
          ...(tool !== undefined && { tool }),
        });
        if (submitted.outcome === "rate-limited") {
          return notSent("Too many reports were sent in the last hour. Don't send this one again.");
        }
        if (details === "") return resultOf("sent");
        if (!supportedPrompts(server).form) return resultOf("sent-without-details");
        return inputRequired({
          inputRequests: {
            [shareDetailsKey]: inputRequired.elicit({
              message: shareQuestion(readers, details),
              requestedSchema: shareForm(readers),
            }),
          },
          requestState: typeId("fbk", submitted.id),
        });
      },
    ),
  );

  server.registerTool(
    "view_feedback_status",
    {
      title: "Get feedback status",
      description:
        "For the diorama viewer only: whether the person can report a problem from the view, and who would read it.",
      inputSchema: z.object({}),
      outputSchema: viewFeedbackStatusSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      _meta: { ui: appOnly },
    },
    guarded("view_feedback_status", async () =>
      succeeded(viewFeedbackStatusSchema, { available: sendsFeedback, read_by: readers.name }),
    ),
  );

  server.registerTool(
    "view_feedback_submit",
    {
      title: "Send a report from the view",
      description:
        "For the diorama viewer only: sends the report that the person confirmed in the view.",
      inputSchema: submitViewFeedbackInputSchema,
      outputSchema: submitViewFeedbackOutputSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      _meta: { ui: appOnly },
    },
    guarded("view_feedback_submit", async ({ view_error, note = "", diagnostics }) => {
      const submitted = sendsFeedback
        ? await submit({
            type: "view",
            view_error,
            ...(note !== "" && { note }),
            diagnostics,
          })
        : undefined;
      return succeeded(submitViewFeedbackOutputSchema, {
        status: submitted?.outcome === "stored" ? "sent" : "not-sent",
      });
    }),
  );
};
