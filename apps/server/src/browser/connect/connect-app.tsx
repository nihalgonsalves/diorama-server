"use client";

import { ExternalLink } from "lucide-react";

import { css, cx } from "#styled-system/css";
import { flex } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { type McpServerInfo, supportedApps } from "../../shared/supported-apps.ts";
import { CopyField } from "../copy-field.tsx";

import { ConnectButton } from "./connect-button.tsx";

const styles = {
  connect: flex({ direction: "column", gap: "3", marginTop: "3" }),
  chips: flex({ wrap: "wrap", align: "center", gap: "2" }),
  label: css({ color: "text-secondary", fontSize: "text-xs", lineHeight: "text-xs" }),
  chip: cx(button(), css({ borderRadius: "full", fontSize: "text-xs", lineHeight: "text-xs" })),
  chipIcon: css({ width: "3", height: "3", strokeWidth: "thick" }),
};

export const ConnectApp = ({
  inspectorUrl,
  ...server
}: McpServerInfo & { inspectorUrl: string | undefined }) => (
  <div className={styles.connect}>
    <div className={styles.chips}>
      <span className={styles.label}>Connect an app:</span>
      {supportedApps.map((app) => (
        <ConnectButton key={app.id} app={app} server={server} className={styles.chip}>
          {app.name}
          {app.connect.type === "link" && (
            <ExternalLink className={styles.chipIcon} aria-hidden="true" />
          )}
        </ConnectButton>
      ))}
      {inspectorUrl !== undefined && (
        <a className={styles.chip} href={inspectorUrl} target="_blank" rel="noopener noreferrer">
          MCP Inspector
          <ExternalLink className={styles.chipIcon} aria-hidden="true" />
        </a>
      )}
    </div>
    <CopyField value={server.mcpUrl} />
  </div>
);
