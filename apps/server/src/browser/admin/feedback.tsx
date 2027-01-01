"use client";

import type {
  AgentReport,
  ClientCapability,
  FeedbackReport,
} from "@diorama-server/core/feedback/feedback-store";
import type { TypeId } from "@diorama-server/core/type-ids";
import { useMutation } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Link } from "waku/router/client";

import { css, cx } from "#styled-system/css";
import { flex } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { emptyListStyle } from "../../shared/empty-list.tsx";
import { type FeedbackEntry, type FeedbackSource, feedbackSources } from "../../shared/feedback.ts";
import { iconStyle } from "../../shared/icon.ts";
import { feedbackListPath } from "../../shared/list-search.ts";
import { listFormat } from "../../shared/locale.ts";
import { pillStyle } from "../../shared/pill.ts";
import { CardRow, CardRows } from "../../shared/section.tsx";
import { useIsHydrated } from "../../shared/use-is-hydrated.ts";
import { orpc } from "../api-client.ts";
import { ConfirmDialog } from "../confirm-dialog.tsx";
import { dayAndTimeOf, dayOf } from "../day.ts";
import { PageLinks } from "../page-links.tsx";
import { notify } from "../toasts.tsx";
import { useRefresh } from "../use-refresh.ts";
import { useStolenClickGuard } from "../use-stolen-click-guard.ts";
import { useTimeZone } from "../use-time-zone.ts";
import { Fact, Facts, ViewDiagnosticFacts, viewErrorSentences } from "../view-report.tsx";
import { withVisibleCharacters } from "../visible-characters.ts";
import { VisibleText } from "../visible-text.tsx";

const small = { color: "text-secondary", fontSize: "text-xs", lineHeight: "text-xs" } as const;

const styles = {
  intro: css({ marginTop: "0", marginBottom: "4", color: "text-secondary" }),
  summary: flex({
    gap: "2",
    cursor: "pointer",
    listStyle: "none",
    "&::-webkit-details-marker": { display: "none" },
  }),
  chevron: cx(
    iconStyle,
    css({
      flexShrink: "0",
      marginTop: "1",
      color: "text-secondary",
      "details[open] > summary > &": { rotate: "[90deg]" },
    }),
  ),
  line: css({ flex: "1", minWidth: "0" }),
  text: css({ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }),
  meta: cx(
    flex({ wrap: "wrap", align: "center", columnGap: "2", rowGap: "1" }),
    css(small, { marginTop: "1" }),
  ),
  body: css({ marginTop: "4", paddingLeft: "6" }),
  filters: flex({ gap: "2", padding: "0", marginTop: "0", marginBottom: "4", listStyle: "none" }),
  note: css({
    marginTop: "0",
    marginBottom: "4",
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  }),
  shared: css({
    marginTop: "4",
    padding: "4",
    borderRadius: "lg",
    background: "background-secondary",
    display: "grid",
    gap: "3",
    "& p": { margin: "0" },
  }),
  sender: css({ fontWeight: "medium", overflowWrap: "anywhere" }),
  small: css(small, { overflowWrap: "anywhere" }),
  actions: css({ marginTop: "4" }),
};

const kindLabels: Record<AgentReport["kind"], string> = {
  missing: "Missing",
  broken: "Broken",
  confusing: "Confusing",
  idea: "Idea",
};

const impactLabels: Record<AgentReport["impact"], string> = {
  blocked: "Blocked the task",
  "worked-around": "Worked around",
  minor: "Minor",
};

const capabilityLabels: Record<ClientCapability, string> = {
  "mcp-apps": "MCP Apps",
  "form-prompts": "form prompts",
  "url-prompts": "link prompts",
  sampling: "sampling",
  roots: "roots",
};

const supportedBy = (capabilities: FeedbackEntry["clientCapabilities"]) => {
  if (capabilities === null) return "Not known";
  if (capabilities.length === 0) return "Nothing optional";
  return listFormat.format(capabilities.map((name) => capabilityLabels[name]));
};

const clientLabel = ({ clientName, clientVersion }: FeedbackEntry) =>
  [clientName ?? "Unknown app", clientVersion].filter((part) => part !== null).join(" ");

const Shared = ({
  shared: { name, email, details, note, userAgent, expires_at: expiresAt },
  now,
  timeZone,
}: {
  shared: NonNullable<FeedbackEntry["shared"]>;
  now: Temporal.Instant;
  timeZone: string;
}) => {
  const sender = <VisibleText>{name ?? email ?? "someone without a name"}</VisibleText>;
  return (
    <div className={styles.shared}>
      <p className={styles.sender}>
        Shared by {sender}
        {name !== null && email !== null && (
          <>
            {" "}
            <span className={styles.small}>
              <VisibleText>{email}</VisibleText>
            </span>
          </>
        )}
      </p>
      {note !== null && (
        <div>
          <p className={styles.small}>Added by {sender}</p>
          <p className={styles.text}>
            <VisibleText>{note}</VisibleText>
          </p>
        </div>
      )}
      <div>
        <p className={styles.small}>Written by the agent</p>
        <p className={styles.text}>
          <VisibleText>{details}</VisibleText>
        </p>
      </div>
      {userAgent !== null && (
        <p className={styles.small}>
          User agent: <VisibleText>{userAgent}</VisibleText>
        </p>
      )}
      <p className={styles.small}>
        All of this is deleted on {dayOf(Temporal.Instant.from(expiresAt), now, timeZone)}. The
        report stays.
      </p>
    </div>
  );
};

const DeleteDialog = ({
  orgId,
  reportId,
  onClose,
}: {
  orgId: TypeId<"org">;
  reportId: TypeId<"fbk">;
  onClose: () => void;
}) => {
  const refresh = useRefresh();
  const guard = useStolenClickGuard();
  const deletion = useMutation({
    networkMode: "always",
    mutationFn: async () => orpc.feedback.delete.call({ org_id: orgId, report_id: reportId }),
    onSuccess: async () => {
      await refresh();
      onClose();
      notify("Deleted the report.");
    },
  });
  return (
    <ConfirmDialog
      open
      title="Delete this report permanently?"
      error={deletion.isError ? "The report couldn’t be deleted." : undefined}
      isPending={deletion.isPending}
      confirmDisabled={guard === "waiting"}
      confirmLabel="Delete permanently"
      pendingLabel="Deleting…"
      onConfirm={() => {
        deletion.mutate();
      }}
      onClose={onClose}
    >
      Deletes the report and any personal details shared with it. This cannot be undone.
    </ConfirmDialog>
  );
};

const titleAndPill = (report: FeedbackReport) =>
  report.type === "agent"
    ? { title: report.summary, pill: kindLabels[report.kind] }
    : { title: viewErrorSentences[report.view_error], pill: "View problem" };

const factsAbout = (report: FeedbackReport): ReactNode =>
  report.type === "agent" ? (
    <>
      {report.tool !== undefined && (
        <Fact label="Tool">
          <VisibleText>{report.tool}</VisibleText>
        </Fact>
      )}
      <Fact label="Impact">{impactLabels[report.impact]}</Fact>
    </>
  ) : (
    <>
      <Fact label="Code">{report.view_error}</Fact>
      <ViewDiagnosticFacts diagnostics={report.diagnostics} />
    </>
  );

const filterLabels: Record<FeedbackSource, string> = {
  agents: "From agents",
  views: "From views",
};

const filters = [
  { source: undefined, label: "All" },
  ...feedbackSources.map((source) => ({ source, label: filterLabels[source] })),
];

export const Feedback = ({
  orgId,
  orgSlug,
  appName,
  from,
  page,
  reports,
  hasNext,
  now: renderedAt,
}: {
  orgId: TypeId<"org">;
  orgSlug: string;
  appName: string;
  from: FeedbackSource | undefined;
  page: number;
  reports: FeedbackEntry[];
  hasNext: boolean;
  now: string;
}) => {
  const timeZone = useTimeZone();
  const isHydrated = useIsHydrated();
  const now = Temporal.Instant.from(renderedAt);
  const [deleting, setDeleting] = useState<TypeId<"fbk">>();
  return (
    <>
      <p className={styles.intro}>What agents and people reported about {appName}.</p>
      <nav aria-label="Reports">
        <ul className={styles.filters}>
          {filters.map(({ source, label }) => (
            <li key={label}>
              <Link
                to={feedbackListPath(orgSlug, source, 1)}
                className={button({ variant: source === from ? undefined : "ghost" })}
                aria-current={source === from ? "page" : undefined}
              >
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {reports.length === 0 ? (
        <p className={emptyListStyle}>{page === 1 ? "No reports yet." : "No more reports."}</p>
      ) : (
        <CardRows>
          {reports.map((entry) => {
            const { id, report, shared, clientCapabilities, created_at: createdAt } = entry;
            const { title, pill } = titleAndPill(report);
            return (
              <CardRow key={id}>
                <details>
                  <summary className={styles.summary}>
                    <ChevronRight className={styles.chevron} aria-hidden="true" />
                    <div className={styles.line}>
                      <div className={styles.text}>{withVisibleCharacters(title)}</div>
                      <div className={styles.meta}>
                        <span className={pillStyle}>{pill}</span>
                        {shared && <span className={pillStyle}>Personal details</span>}
                        <span>
                          <VisibleText>{clientLabel(entry)}</VisibleText> ·{" "}
                          <time dateTime={createdAt}>
                            {dayAndTimeOf(Temporal.Instant.from(createdAt), now, timeZone)}
                          </time>
                        </span>
                      </div>
                    </div>
                  </summary>
                  <div className={styles.body}>
                    {report.type === "view" && report.note !== undefined && (
                      <p className={styles.note}>
                        <VisibleText>{report.note}</VisibleText>
                      </p>
                    )}
                    <Facts>
                      {factsAbout(report)}
                      <Fact label="Server version">{entry.serverVersion}</Fact>
                      <Fact label="App supports">{supportedBy(clientCapabilities)}</Fact>
                    </Facts>
                    {shared && <Shared shared={shared} now={now} timeZone={timeZone} />}
                    <div className={styles.actions}>
                      <button
                        type="button"
                        className={button({ variant: "danger" })}
                        disabled={!isHydrated}
                        onClick={() => {
                          setDeleting(id);
                        }}
                      >
                        Delete…
                      </button>
                    </div>
                  </div>
                </details>
              </CardRow>
            );
          })}
        </CardRows>
      )}
      <PageLinks
        page={page}
        hasNext={hasNext}
        pathOf={(to) => feedbackListPath(orgSlug, from, to)}
      />
      {deleting !== undefined && (
        <DeleteDialog
          orgId={orgId}
          reportId={deleting}
          onClose={() => {
            setDeleting(undefined);
          }}
        />
      )}
    </>
  );
};
