"use client";

import { Wrench } from "lucide-react";

import { css } from "#styled-system/css";
import { flex } from "#styled-system/patterns";

import type { McpServerInfo } from "../../shared/supported-apps.ts";

import { appTileIconStyle, AppTiles, appTileStyle } from "./app-tiles.tsx";

const styles = {
  connect: flex({ direction: "column", gap: "3", marginTop: "3" }),
  label: css({ margin: "0", color: "text-secondary" }),
};

export const ConnectApp = ({
  inspectorUrl,
  ...server
}: McpServerInfo & { inspectorUrl: string | undefined }) => (
  <div className={styles.connect}>
    <p className={styles.label}>Connect an app:</p>
    <AppTiles server={server}>
      {inspectorUrl !== undefined && (
        <li>
          <a className={appTileStyle} href={inspectorUrl} target="_blank" rel="noopener noreferrer">
            <Wrench className={appTileIconStyle} aria-hidden="true" />
            MCP Inspector
          </a>
        </li>
      )}
    </AppTiles>
  </div>
);
