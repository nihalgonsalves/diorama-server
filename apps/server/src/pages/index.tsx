import "@fontsource-variable/bricolage-grotesque/opsz.css";

import { Link2, Lock, type LucideIcon, MessageSquare, Server, Shield, Users } from "lucide-react";
import type { ReactNode } from "react";
import { requestNotFound } from "waku/router/server";

import { css, cva, cx } from "#styled-system/css";
import { flex, hstack } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { AppIcon } from "../browser/app-icon.tsx";
import { ConnectAgents } from "../browser/home/connect-agents.tsx";
import { DemoProvider } from "../browser/home/demo-context.tsx";
import { PaperBox } from "../browser/home/paper-box.tsx";
import { AppFooter } from "../components/app-footer.tsx";
import { PublicPageHead } from "../components/public-page-head.tsx";
import { pageContext } from "../http/page-context.ts";
import { docsPath, selfHostingDocsPath } from "../shared/docs.ts";
import { llmsTxtPath } from "../shared/llms-txt.ts";
import { signInPath } from "../shared/shell.ts";
import { TopBar } from "../shared/top-bar.tsx";

const connectId = "connect";

const contrast = "[light-dark({colors.background-secondary}, {colors.background-primary})]";

const styles = {
  page: css({
    minHeight: "[100dvh]",
    background: "background-primary",
  }),
  brand: hstack({ gap: "2", minWidth: "0", fontWeight: "semibold" }),
  truncate: css({ truncate: true }),
  docsLink: css({ color: "on-stage", _hover: { color: "on-stage", textDecoration: "underline" } }),
  secondaryAction: css({
    borderColor: "on-stage-secondary",
    background: "background-ghost",
    color: "on-stage",
    _hover: { background: "stage-light" },
  }),
  hero: css({
    // Not `hidden`, which would let focus scroll the box out of place.
    overflowX: "clip",
    paddingBlockStart: "3",
    paddingBlockEnd: "8",
    paddingInline: "4",
    background: "stage",
    color: "on-stage",
    textAlign: "center",
  }),
  headline: css({
    overflowWrap: "anywhere",
    textWrap: "balance",
    fontWeight: "bold",
    fontSize: "[clamp(2.25rem, 6vw, 3.75rem)]",
    lineHeight: "[1.1]",
    letterSpacing: "[-0.03em]",
    // Two lines in the fallback font too, so that nothing moves when the web font loads.
    _narrow: { maxWidth: "[20rem]", marginInline: "auto" },
  }),
  lead: css({
    maxWidth: "[38rem]",
    marginInline: "auto",
    marginTop: "2",
    color: "on-stage-secondary",
    fontSize: "text-lg",
    lineHeight: "text-lg",
    textWrap: "balance",
  }),
  actions: flex({
    wrap: "wrap",
    justify: "center",
    gap: "3",
    marginBlockStart: "4",
    marginBlockEnd: "[calc({spacing.8} + {spacing.2})]",
    _narrow: { marginBlockEnd: "8" },
  }),
  band: cva({
    base: { paddingBlock: "[3.5rem]", paddingInline: "6", _narrow: { paddingInline: "4" } },
    variants: { look: { contrast: { background: contrast }, hero: { background: "stage" } } },
  }),
  inner: css({ maxWidth: "[64rem]", marginInline: "auto" }),
  heading: css({
    textWrap: "balance",
    textBox: "trim-both cap alphabetic",
    fontWeight: "bold",
    fontSize: "heading-2xl",
    lineHeight: "heading-2xl",
    letterSpacing: "[-0.02em]",
  }),
  description: css({
    marginTop: "4",
    color: "text-secondary",
    fontSize: "text-lg",
    lineHeight: "text-lg",
    textWrap: "pretty",
  }),
  features: css({
    display: "grid",
    gridAutoFlow: "column",
    gridTemplateRows: "[repeat(2, auto)]",
    justifyContent: "space-between",
    rowGap: "6",
    columnGap: "8",
    margin: "0",
    padding: "0",
    listStyle: "none",
    fontSize: "text-md",
    lineHeight: "text-md",
    fontWeight: "medium",
    "@media (width < 64rem)": {
      gridTemplateRows: "[repeat(3, auto)]",
      gridAutoColumns: "[minmax(0, 1fr)]",
    },
    _narrow: { gridAutoFlow: "row", gridTemplateRows: "[none]" },
  }),
  feature: flex({ align: "center", gap: "3" }),
  featureIcon: css({ flexShrink: "0", width: "6", height: "6", color: "text-secondary" }),
  footer: css({ background: contrast }),
};

const features: { icon: LucideIcon; text: string }[] = [
  { icon: Users, text: "See everyone’s changes live" },
  { icon: MessageSquare, text: "Comment on a page to change it" },
  { icon: Link2, text: "One link, always the latest version" },
  { icon: Lock, text: "Private until you invite people" },
  { icon: Shield, text: "Every page runs in its own sandbox" },
  { icon: Server, text: "Self-host with your own SSO (OIDC)" },
];

const Band = ({
  id,
  look,
  children,
}: {
  id?: string;
  look: "contrast" | "hero";
  children: ReactNode;
}) => (
  <section id={id} className={styles.band({ look })}>
    <div className={styles.inner}>{children}</div>
  </section>
);

const Features = () => (
  <ul className={styles.features}>
    {features.map(({ icon: Icon, text }) => (
      <li key={text} className={styles.feature}>
        <Icon className={styles.featureIcon} aria-hidden="true" />
        {text}
      </li>
    ))}
  </ul>
);

export default function HomePage() {
  const { appName, mcpUrl, isHomePage, selfHostingDocsEnabled } = pageContext();
  if (!isHomePage) {
    requestNotFound();
    return null;
  }
  return (
    <div className={styles.page} data-app-page data-home-page>
      <PublicPageHead
        title={`${appName}: a home for every page`}
        description="Publish pages from Claude, ChatGPT or any other agent, and invite people to use them in their own chat or in a browser."
        path="/"
      />
      <link rel="describedby" href={llmsTxtPath} type="text/plain" />
      <TopBar
        look="stage"
        sticky
        start={
          <span className={styles.brand}>
            <AppIcon />
            <span className={styles.truncate}>{appName}</span>
          </span>
        }
        end={
          <>
            <a href={docsPath} className={cx(button({ variant: "ghost" }), styles.docsLink)}>
              Docs
            </a>
            <a href={signInPath("/")} className={cx(button(), styles.secondaryAction)}>
              Sign in
            </a>
          </>
        }
      />
      <main>
        <section className={styles.hero}>
          <div className={styles.inner}>
            <h1 className={styles.headline}>A home for every page</h1>
            <p className={styles.lead}>
              Create interactive pages with your favourite AI. Invite people to work together in
              real time from chat or a browser.
            </p>
            <div className={styles.actions}>
              <a href={`#${connectId}`} className={button({ size: "large", variant: "primary" })}>
                Get started
              </a>
              {selfHostingDocsEnabled && (
                <a
                  href={selfHostingDocsPath}
                  className={cx(button({ size: "large" }), styles.secondaryAction)}
                >
                  Self-host
                </a>
              )}
            </div>
            <DemoProvider>
              <PaperBox />
            </DemoProvider>
          </div>
        </section>
        <Band look="contrast">
          <Features />
        </Band>
        <Band id={connectId} look="hero">
          <h2 className={styles.heading}>Works with the agent you already use</h2>
          <p className={styles.description}>
            Choose an app, then sign in to connect it. Your first sign-in creates your account.
          </p>
          <ConnectAgents appName={appName} mcpUrl={mcpUrl.href} />
        </Band>
      </main>
      <AppFooter className={styles.footer}>
        <a href={llmsTxtPath}>llms.txt</a>
      </AppFooter>
    </div>
  );
}

export const getConfig = async () => ({ render: "dynamic" }) as const;
