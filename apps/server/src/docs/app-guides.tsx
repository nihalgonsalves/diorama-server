import { Callout } from "fumadocs-ui/components/callout";
import { Heading } from "fumadocs-ui/components/heading";
import { Check, CircleAlert, ExternalLink, type LucideIcon, X } from "lucide-react";

import { css, cx } from "#styled-system/css";
import { flex } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { CopyField } from "../browser/copy-field.tsx";
import { StepContent, StepList } from "../browser/step-list.tsx";
import { pageContext } from "../http/page-context.ts";
import { iconStyle } from "../shared/icon.ts";
import {
  guideTitle,
  type McpServerInfo,
  type SupportedApp,
  supportedApps,
} from "../shared/supported-apps.ts";

import { type AppFact, factLabels, factsFor, needsInstalledApp } from "./app-facts.ts";
import { fileTransferHosts } from "./file-transfer-hosts.ts";

const styles = {
  guide: css({
    // The same as the space that the heading's own margin leaves below the line.
    marginTop: "8",
    borderTopWidth: "regular",
    borderTopStyle: "solid",
    borderTopColor: "border-primary",
  }),
  header: flex({ wrap: "wrap", align: "baseline", justify: "space-between", columnGap: "4" }),
  docsLink: css({ fontSize: "text-sm", lineHeight: "text-sm" }),
  setup: cx("not-prose", flex({ direction: "column", gap: "6" })),
  facts: cx(
    "not-prose",
    flex({ direction: "column", gap: "2", padding: "0", marginBlock: "4", listStyle: "none" }),
  ),
  fact: flex({ align: "center", gap: "3" }),
  goodIcon: css({ flexShrink: "0", color: "text-success" }),
  plainIcon: css({ flexShrink: "0", color: "text-secondary" }),
  attentionIcon: css({ flexShrink: "0", color: "text-warning" }),
  spokenLabel: css({ srOnly: true }),
  open: cx(button({ variant: "primary" }), css({ alignSelf: "flex-start" })),
};

const factIcons: Record<AppFact["kind"], { Icon: LucideIcon; style: string }> = {
  "opens-in-chat": { Icon: Check, style: styles.goodIcon },
  "opens-in-browser": { Icon: ExternalLink, style: styles.plainIcon },
  "works-in": { Icon: Check, style: styles.goodIcon },
  "not-in": { Icon: X, style: styles.plainIcon },
  before: { Icon: CircleAlert, style: styles.attentionIcon },
};

export const connectPageAppsHeadingId = "choose-your-app";

export const appGuideHeadings = supportedApps.map((app) => ({
  title: guideTitle(app),
  url: `#${app.id}`,
  depth: 3,
}));

const thisServer = (): McpServerInfo => {
  const { appName, mcpUrl } = pageContext();
  return { appName, mcpUrl: mcpUrl.href };
};

export const ServerAddress = () => (
  <div className="not-prose">
    <CopyField value={thisServer().mcpUrl} />
  </div>
);

export const FileTransferHosts = () => (
  <div className={styles.setup}>
    {fileTransferHosts(pageContext()).map((host) => (
      <StepContent key={host.heading} step={host} />
    ))}
  </div>
);

const Setup = ({ app, server }: { app: SupportedApp; server: McpServerInfo }) => {
  const { name, connect } = app;
  if (connect.type === "steps") return <StepList steps={connect.stepsFor(server)} />;
  const opensApp = needsInstalledApp(app, server);
  return (
    <a
      className={styles.open}
      href={connect.urlFor(server)}
      target={opensApp ? undefined : "_blank"}
      rel="noopener noreferrer"
    >
      {opensApp ? `Open in ${name}` : `Add to ${name}`}
      <ExternalLink className={iconStyle} aria-hidden="true" />
    </a>
  );
};

const Fact = ({ fact: { kind, text } }: { fact: AppFact }) => {
  const { Icon, style } = factIcons[kind];
  const label = factLabels[kind];
  return (
    <li className={styles.fact}>
      <Icon className={cx(iconStyle, style)} aria-hidden="true" />
      <span>
        {label !== undefined && <span className={styles.spokenLabel}>{label}: </span>}
        {text}
      </span>
    </li>
  );
};

const AppFacts = ({ app, server }: { app: SupportedApp; server: McpServerInfo }) => (
  <ul className={styles.facts}>
    {factsFor(app, { server, connectsWith: "button" }).map((fact) => (
      <Fact key={`${fact.kind} ${fact.text}`} fact={fact} />
    ))}
  </ul>
);

const AppGuide = ({ app, server }: { app: SupportedApp; server: McpServerInfo }) => {
  const { name, guide } = app;
  return (
    <section className={styles.guide} aria-labelledby={app.id}>
      <div className={styles.header}>
        <Heading as="h3" id={app.id}>
          {guideTitle(app)}
        </Heading>
        <a
          className={styles.docsLink}
          href={guide.docsUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          {name}’s documentation
        </a>
      </div>
      <AppFacts app={app} server={server} />
      {guide.warning && (
        <Callout type="warn" title={guide.warning.title}>
          <ul>
            {guide.warning.points.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
          <a href={guide.warning.link.url} target="_blank" rel="noopener noreferrer">
            {guide.warning.link.label}
          </a>
        </Callout>
      )}
      <div className={styles.setup}>
        <Setup app={app} server={server} />
        {guide.alternative && <StepContent step={guide.alternative(server)} />}
      </div>
    </section>
  );
};

export const AppGuides = () => {
  const server = thisServer();
  return supportedApps.map((app) => <AppGuide key={app.id} app={app} server={server} />);
};
