"use client";

import { ExternalLink } from "lucide-react";
import { Fragment } from "react";

import { css } from "#styled-system/css";
import { flex } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { focusRing } from "../../shared/focus-ring.ts";
import { iconStyle } from "../../shared/icon.ts";
import { type McpServerInfo, supportedApps } from "../../shared/supported-apps.ts";
import { ConnectButton } from "../connect/connect-button.tsx";
import { CopyField } from "../copy-field.tsx";

const styles = {
  apps: css({
    display: "grid",
    gridTemplateColumns: "[repeat(5, minmax(0, 1fr))]",
    gap: "4",
    padding: "0",
    marginTop: "8",
    marginInline: "-2",
    listStyle: "none",
    "@media (width < 36rem)": { gridTemplateColumns: "[minmax(0, 1fr)]", gap: "1" },
  }),
  app: flex({
    direction: "column",
    "@media (width < 36rem)": {
      flexDirection: "row",
      gap: "3",
      textAlign: "start",
    },
    align: "center",
    width: "full",
    height: "full",
    padding: "2",
    borderStyle: "none",
    borderRadius: "xl",
    background: "background-ghost",
    color: "text-primary",
    font: "inherit",
    fontWeight: "medium",
    textAlign: "center",
    textDecoration: "none",
    cursor: "pointer",
    _hover: {
      background: "[light-dark({colors.background-secondary}, {colors.background-primary})]",
    },
    _focusVisible: focusRing,
    _disabled: { cursor: "not-allowed" },
  }),
  drawing: css({
    width: "full",
    height: "auto",
    marginBottom: "2",
    "@media (width < 36rem)": { width: "[calc(2 * {spacing.8})]", marginBottom: "0" },
  }),
  formerName: css({
    display: "block",
    color: "text-secondary",
    fontSize: "text-xs",
    lineHeight: "text-xs",
    fontWeight: "normal",
  }),
  connect: css({
    paddingTop: "2",
    marginTop: "auto",
    "@media (width < 36rem)": { paddingTop: "0", marginTop: "0", marginInlineStart: "auto" },
  }),
  others: css({
    display: "grid",
    gridTemplateColumns: "[repeat(2, minmax(0, 1fr))]",
    columnGap: "8",
    marginTop: "8",
    _narrow: { gridTemplateColumns: "[minmax(0, 1fr)]" },
  }),
  instruction: css({
    display: "grid",
    gridRow: "[span 3]",
    gridTemplateRows: "subgrid",
    _narrow: { "& + &": { marginTop: "8" } },
  }),
  // Stretches the field to its neighbour's height when only one of them wraps.
  field: css({ display: "grid" }),
  label: css({ fontWeight: "medium", fontSize: "text-lg", lineHeight: "text-lg" }),
  text: css({
    marginBottom: "3",
    color: "text-secondary",
    fontSize: "text-md",
    lineHeight: "text-md",
    textWrap: "pretty",
  }),
  steps: css({
    padding: "0",
    borderStyle: "none",
    background: "background-ghost",
    color: "text-primary",
    font: "inherit",
    textDecoration: "underline",
    cursor: "pointer",
  }),
};

const linkApps = supportedApps.filter(({ shows }) => shows.type === "as-link");

export const ConnectAgents = (server: McpServerInfo) => (
  <>
    <ul className={styles.apps}>
      {supportedApps.map(
        (app) =>
          app.shows.type === "in-chat" && (
            <li key={app.id}>
              <ConnectButton app={app} server={server} className={styles.app}>
                <img
                  src={app.shows.drawing}
                  width="120"
                  height="84"
                  alt=""
                  className={styles.drawing}
                />
                <span>
                  {app.name}
                  {app.formerName !== undefined && (
                    <span className={styles.formerName}>formerly {app.formerName}</span>
                  )}
                </span>
                <span className={styles.connect}>
                  <span className={button({ variant: "primary" })}>
                    Connect
                    {app.connect.type === "link" && (
                      <ExternalLink className={iconStyle} aria-hidden="true" />
                    )}
                  </span>
                </span>
              </ConnectButton>
            </li>
          ),
      )}
    </ul>
    <div className={styles.others}>
      <div className={styles.instruction}>
        <p className={styles.label}>Using Claude Code, Codex or another agent?</p>
        <p className={styles.text}>
          Add this address
          {linkApps.map((app, index) => (
            <Fragment key={app.id}>
              {index === 0 ? ", or follow the " : " or the "}
              <ConnectButton app={app} server={server} className={styles.steps}>
                steps for {app.name}
              </ConnectButton>
            </Fragment>
          ))}
          .
        </p>
        <div className={styles.field}>
          <CopyField value={server.mcpUrl} />
        </div>
      </div>
      <div className={styles.instruction}>
        <p className={styles.label}>Then ask for a page</p>
        <p className={styles.text}>In a terminal, you get a link to open in your browser.</p>
        <div className={styles.field}>
          <CopyField value="Make a diorama to plan my week." />
        </div>
      </div>
    </div>
  </>
);
