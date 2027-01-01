import type {
  HostCapability,
  ViewDiagnostics,
  ViewErrorCode,
} from "@diorama-server/core/feedback/feedback-store";
import type { ReactNode } from "react";

import { css } from "#styled-system/css";

import { VisibleText } from "./visible-text.tsx";

const styles = {
  container: css({ containerType: "inline-size" }),
  facts: css({
    display: "grid",
    rowGap: "2",
    margin: "0",
    fontSize: "text-sm",
    lineHeight: "text-sm",
    "& dt": { color: "text-secondary" },
    "& dd": { margin: "0", minWidth: "0", overflowWrap: "anywhere" },
  }),
  fact: css({
    "@container (min-width: 28rem)": {
      display: "grid",
      gridTemplateColumns: "[8rem 1fr]",
      columnGap: "4",
    },
  }),
  line: css({ display: "block" }),
};

export const Facts = ({ children }: { children: ReactNode }) => (
  <div className={styles.container}>
    <dl className={styles.facts}>{children}</dl>
  </div>
);

export const Fact = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className={styles.fact}>
    <dt>{label}</dt>
    <dd>{children}</dd>
  </div>
);

export const viewErrorSentences: Record<ViewErrorCode, string> = {
  "server-tools-missing": "The app doesn’t let views call this server.",
  "frame-origins-unsupported": "The view couldn’t tell which sites it was shown in.",
  "view-call-failed": "The view’s call to this server failed.",
  "view-result-unusable": "An answer from this server reached the view incomplete or changed.",
  "frame-origin-refused": "The app doesn’t let the view show pages from this server.",
  "page-no-answer": "The page’s frame didn’t answer the view.",
  "page-not-shown": "The page didn’t show up in time.",
  "cookies-refused": "The page couldn’t be signed in, perhaps because of blocked cookies.",
  "page-load-failed": "The page couldn’t be loaded because of an unexpected error.",
};

const capabilityLabels: Record<HostCapability, string> = {
  openLinks: "links",
  downloadFile: "downloads",
  serverTools: "server tools",
  serverResources: "server resources",
  logging: "logs",
  sandbox: "sandbox limits",
  updateModelContext: "context for the agent",
  message: "chat messages",
  sampling: "sampling",
  viewState: "saved state",
  experimental: "experimental features",
};

const displayModeLabels: Record<ViewDiagnostics["display_mode"], string> = {
  inline: "In the chat",
  fullscreen: "Full screen",
  pip: "Picture in picture",
};

export const HostFacts = ({
  host: { host_name: name, host_version: version, host_capabilities: capabilities },
}: {
  host: Pick<ViewDiagnostics, "host_name" | "host_version" | "host_capabilities">;
}) => (
  <>
    <Fact label="Chat app">
      <VisibleText>
        {[name ?? "Unknown", version].filter((part) => part !== null).join(" ")}
      </VisibleText>
    </Fact>
    <Fact label="Lets views use">
      {capabilities.length === 0
        ? "Nothing optional"
        : capabilities.map((capability) => capabilityLabels[capability]).join(", ")}
    </Fact>
  </>
);

export const ViewDiagnosticFacts = ({
  diagnostics: {
    display_mode: displayMode,
    theme,
    view_width: width,
    view_height: height,
    user_agent: userAgent,
    framed_in: framedIn,
    ...host
  },
}: {
  diagnostics: ViewDiagnostics;
}) => (
  <>
    <HostFacts host={host} />
    <Fact label="Shown">
      {displayModeLabels[displayMode]}, {width} × {height} pixels
      {theme !== null && `, ${theme} theme`}
    </Fact>
    <Fact label="Browser">
      <VisibleText>{userAgent}</VisibleText>
    </Fact>
    <Fact label="Framed by">
      {framedIn === null
        ? "Not known"
        : [...new Set(framedIn)].map((origin) => (
            <span key={origin} className={styles.line}>
              <VisibleText>{origin}</VisibleText>
            </span>
          ))}
    </Fact>
  </>
);
