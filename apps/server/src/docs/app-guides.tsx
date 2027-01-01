import { Callout } from "fumadocs-ui/components/callout";
import { Heading } from "fumadocs-ui/components/heading";
import { Check, CircleAlert, ExternalLink, type LucideIcon, X } from "lucide-react";
import type { ReactNode } from "react";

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
  opensInstalledApp,
  type SupportedApp,
  supportedApps,
} from "../shared/supported-apps.ts";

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
  spokenLabel: css({ srOnly: true }),
  open: cx(button({ variant: "primary" }), css({ alignSelf: "flex-start" })),
};

const factIconStyles = {
  yes: css({ flexShrink: "0", color: "text-success" }),
  plain: css({ flexShrink: "0", color: "text-secondary" }),
  attention: css({ flexShrink: "0", color: "text-warning" }),
};

/** The id of the heading in connect.mdx that the guides are under. */
export const appGuidesParentId = "choose-your-app";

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

const Setup = ({
  app: { name, connect },
  server,
}: {
  app: SupportedApp;
  server: McpServerInfo;
}) => {
  if (connect.type === "steps") return <StepList steps={connect.stepsFor(server)} />;
  const url = connect.urlFor(server);
  const needsInstalledApp = opensInstalledApp(url);
  return (
    <a
      className={styles.open}
      href={url}
      target={needsInstalledApp ? undefined : "_blank"}
      rel="noopener noreferrer"
    >
      {needsInstalledApp ? `Open in ${name}` : `Add to ${name}`}
      <ExternalLink className={iconStyle} aria-hidden="true" />
    </a>
  );
};

const Fact = ({
  icon: Icon,
  look,
  label,
  children,
}: {
  icon: LucideIcon;
  look: keyof typeof factIconStyles;
  label?: string;
  children: ReactNode;
}) => (
  <li className={styles.fact}>
    <Icon className={cx(iconStyle, factIconStyles[look])} aria-hidden="true" />
    <span>
      {label !== undefined && <span className={styles.spokenLabel}>{label}: </span>}
      {children}
    </span>
  </li>
);

const AppFacts = ({
  app: { name, shows, connect, guide },
  server,
}: {
  app: SupportedApp;
  server: McpServerInfo;
}) => {
  const { worksIn, linkOnlyIn = [], notIn = [], before = [] } = guide;
  const needsInstalledApp = connect.type === "link" && opensInstalledApp(connect.urlFor(server));
  return (
    <ul className={styles.facts}>
      {shows === "in-chat" ? (
        <Fact icon={Check} look="yes">
          Dioramas open in the chat
        </Fact>
      ) : (
        <Fact icon={ExternalLink} look="plain">
          Dioramas open in your browser
        </Fact>
      )}
      {linkOnlyIn.map((place) => (
        <Fact key={place} icon={ExternalLink} look="plain">
          {place}: dioramas open in your browser
        </Fact>
      ))}
      {worksIn.map((place) => (
        <Fact key={place} icon={Check} look="yes" label="Works in">
          {place}
        </Fact>
      ))}
      {notIn.map((place) => (
        <Fact key={place} icon={X} look="plain" label="Doesn’t work in">
          {place}
        </Fact>
      ))}
      {before.map((step) => (
        <Fact key={step} icon={CircleAlert} look="attention" label="Before you start">
          {step}
        </Fact>
      ))}
      {needsInstalledApp && (
        <Fact icon={CircleAlert} look="attention" label="Before you start">
          The button needs {name} installed
        </Fact>
      )}
    </ul>
  );
};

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
