"use client";

import { useQuery } from "@tanstack/react-query";
import { Check, ExternalLink } from "lucide-react";
import { type ReactNode, useState } from "react";
import type { z } from "zod";

import { css, cx } from "#styled-system/css";
import { flex } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import type { firstDioramaScopeSchema } from "../../shared/api.ts";
import { iconStyle } from "../../shared/icon.ts";
import { listFormat } from "../../shared/locale.ts";
import { cardRowsStyle, cardRowStyle, Section } from "../../shared/section.tsx";
import { type McpServerInfo, supportedApps } from "../../shared/supported-apps.ts";
import { useIsHydrated } from "../../shared/use-is-hydrated.ts";
import { isUnauthorized, orpc } from "../api-client.ts";
import { ConnectButton } from "../connect/connect-button.tsx";
import { CopyField } from "../copy-field.tsx";
import { stepNumberStyle } from "../step-number.ts";
import { useRefresh } from "../use-refresh.ts";

const checkEvery = Temporal.Duration.from({ seconds: 4 });
const checkFor = Temporal.Duration.from({ minutes: 10 });

const prompts = [
  "Make a diorama to plan my week.",
  "Make a diorama to track a project, with a checklist and notes.",
  "Turn the file I attached into a diorama.",
];

const styles = {
  step: cx(cardRowStyle, flex({ gap: "3" })),
  content: css({ flex: "1", minWidth: "0" }),
  header: flex({ wrap: "wrap", align: "center", justify: "space-between", columnGap: "3" }),
  heading: css({
    margin: "0",
    fontSize: "text-md",
    lineHeight: "text-md",
    fontWeight: "medium",
    overflowWrap: "anywhere",
  }),
  waiting: css({ color: "text-secondary" }),
  text: css({ margin: "0", color: "text-secondary" }),
  choices: flex({ direction: "column", gap: "3", marginTop: "3" }),
  apps: flex({ wrap: "wrap", gap: "2" }),
  prompts: flex({ direction: "column", gap: "2", marginTop: "3" }),
  after: css({ marginTop: "3" }),
};

const Step = ({
  marker,
  isCurrent,
  children,
}: {
  marker: ReactNode;
  isCurrent: boolean;
  children: ReactNode;
}) => (
  <li className={styles.step} aria-current={isCurrent ? "step" : undefined}>
    <span className={stepNumberStyle({ look: isCurrent ? "current" : "plain" })} aria-hidden="true">
      {marker}
    </span>
    <div className={styles.content}>{children}</div>
  </li>
);

type Scope = z.infer<typeof firstDioramaScopeSchema>;

const ReloadOnProgress = ({ scope, connectedApps }: { scope: Scope; connectedApps: string[] }) => {
  const refresh = useRefresh();
  const [until] = useState(() => Temporal.Now.instant().add(checkFor));
  const input = { scope };
  useQuery({
    queryKey: orpc.firstDiorama.progress.queryKey({ input }),
    queryFn: async ({ signal }) => {
      const progress = await orpc.firstDiorama.progress.call(input, { signal });
      const changedApps = new Set(progress.connected_apps).symmetricDifference(
        new Set(connectedApps),
      );
      if (progress.has_dioramas || changedApps.size > 0) await refresh();
      return progress;
    },
    refetchOnReconnect: false,
    refetchOnWindowFocus: ({ state }) => !isUnauthorized(state.error),
    refetchInterval: ({ state }) =>
      !isUnauthorized(state.error) &&
      Temporal.Instant.compare(Temporal.Now.instant(), until) < 0 &&
      checkEvery.total("milliseconds"),
    retry: false,
  });
  return null;
};

const AppNames = ({ names }: { names: string[] }) =>
  listFormat
    .formatToParts(names)
    .map(({ type, value }) => (type === "element" ? <bdi key={value}>{value}</bdi> : value));

export const FirstDiorama = ({
  server,
  scope,
  connectedApps,
  children,
}: {
  server: McpServerInfo;
  scope: Scope;
  connectedApps: string[];
  children?: ReactNode;
}) => {
  const isHydrated = useIsHydrated();
  const [isAddingAnother, setIsAddingAnother] = useState(false);
  const isConnected = connectedApps.length > 0;
  return (
    <Section heading="Make a diorama">
      <ReloadOnProgress key={connectedApps.length} scope={scope} connectedApps={connectedApps} />
      <ol className={cardRowsStyle}>
        <Step marker={isConnected ? <Check className={iconStyle} /> : 1} isCurrent={!isConnected}>
          <div className={styles.header}>
            <h3 className={styles.heading}>
              {isConnected ? (
                <>
                  <AppNames names={connectedApps} /> {connectedApps.length === 1 ? "is" : "are"}{" "}
                  connected
                </>
              ) : (
                "Connect the app you chat in"
              )}
            </h3>
            {isConnected && (
              <button
                type="button"
                className={button({ variant: "link" })}
                disabled={!isHydrated}
                aria-expanded={isAddingAnother}
                onClick={() => {
                  setIsAddingAnother(!isAddingAnother);
                }}
              >
                Connect another app
              </button>
            )}
          </div>
          {/* Stays mounted, so that connecting an app doesn't close the steps someone is reading. */}
          <div hidden={isConnected && !isAddingAnother}>
            <div className={styles.choices}>
              <div className={styles.apps}>
                {supportedApps.map((app) => (
                  <ConnectButton key={app.id} app={app} server={server} className={button()}>
                    {app.name}
                    {app.connect.type === "link" && (
                      <ExternalLink className={iconStyle} aria-hidden="true" />
                    )}
                  </ConnectButton>
                ))}
              </div>
              <p className={styles.text}>Using another agent? Add this address.</p>
              <CopyField value={server.mcpUrl} />
            </div>
          </div>
        </Step>
        <Step marker={2} isCurrent={isConnected}>
          <h3 className={cx(styles.heading, !isConnected && styles.waiting)}>Ask it for a page</h3>
          {isConnected && (
            <>
              <p className={styles.text}>
                Paste one of these into a new chat, or use your own words. Your page appears here
                once it’s published.
              </p>
              <div className={styles.prompts}>
                {prompts.map((prompt) => (
                  <CopyField key={prompt} value={prompt} />
                ))}
              </div>
            </>
          )}
        </Step>
      </ol>
      {children !== undefined && <div className={styles.after}>{children}</div>}
    </Section>
  );
};
