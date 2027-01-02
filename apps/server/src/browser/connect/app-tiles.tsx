"use client";

import { Plus } from "lucide-react";
import type { ReactNode } from "react";

import { css } from "#styled-system/css";
import { flex } from "#styled-system/patterns";

import { AppLogo } from "../../shared/app-logo.tsx";
import { focusRing } from "../../shared/focus-ring.ts";
import {
  type McpServerInfo,
  opensInstalledApp,
  type SupportedApp,
  supportedApps,
} from "../../shared/supported-apps.ts";

import { AppName } from "./app-name.tsx";
import { ConnectButton } from "./connect-button.tsx";

const styles = {
  tiles: css({
    display: "grid",
    gridTemplateColumns: "[repeat(auto-fill, minmax(min(9rem, 100%), 1fr))]",
    gap: "2",
    margin: "0",
    padding: "0",
    listStyle: "none",
  }),
  opens: css({ srOnly: true }),
};

export const appTileStyle = flex({
  align: "center",
  gap: "3",
  width: "full",
  height: "full",
  padding: "3",
  borderWidth: "regular",
  borderStyle: "solid",
  borderColor: "border-primary",
  borderRadius: "md",
  background: "background-ghost",
  color: "text-primary",
  font: "inherit",
  fontWeight: "medium",
  textAlign: "start",
  textDecoration: "none",
  cursor: "pointer",
  _hover: { background: "background-secondary" },
  _focusVisible: focusRing,
  _disabled: { cursor: "not-allowed" },
});

export const appTileIconStyle = css({ flexShrink: "0", width: "6", height: "6" });

const otherApp: Pick<SupportedApp, "name" | "connect"> = {
  name: "your app",
  connect: {
    type: "steps",
    stepsFor: ({ mcpUrl }) => [
      { heading: "Copy the server address", copy: mcpUrl },
      {
        heading: "Add it to your app",
        text: "Add it as a remote MCP server. If the app asks, choose HTTP or Streamable HTTP, and OAuth.",
      },
      { heading: "Sign in", text: "Your browser opens so that you can sign in and allow access." },
    ],
  },
};

const whatOpens = (url: string) => (opensInstalledApp(url) ? "opens the app" : "opens a new tab");

export const AppTiles = ({ server, children }: { server: McpServerInfo; children?: ReactNode }) => (
  <ul className={styles.tiles}>
    {supportedApps.map((app) => (
      <li key={app.id}>
        <ConnectButton app={app} server={server} className={appTileStyle}>
          <AppLogo app={app.id} />
          <span>
            <AppName app={app} />
            {app.connect.type === "link" && (
              <span className={styles.opens}> ({whatOpens(app.connect.urlFor(server))})</span>
            )}
          </span>
        </ConnectButton>
      </li>
    ))}
    <li>
      <ConnectButton app={otherApp} server={server} className={appTileStyle}>
        <Plus className={appTileIconStyle} aria-hidden="true" />
        Other app
      </ConnectButton>
    </li>
    {children}
  </ul>
);
