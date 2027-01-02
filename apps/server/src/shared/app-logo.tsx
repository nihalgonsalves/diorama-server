import Claude from "@thesvg/react/claude";
import ClaudeCode from "@thesvg/react/claude-code";
import Codex from "@thesvg/react/codex";
import Cursor from "@thesvg/react/cursor";
import Antigravity from "@thesvg/react/google-antigravity";
import Gemini from "@thesvg/react/google-gemini";
import Goose from "@thesvg/react/goose-codename";
import Grok from "@thesvg/react/grok";
import OpenAI from "@thesvg/react/openai";
import Opencode from "@thesvg/react/opencode";
import VsCode from "@thesvg/react/visual-studio-code";
import type { ReactNode } from "react";

import { css, cx } from "#styled-system/css";

import type { SupportedAppId } from "./supported-apps.ts";

// Hovering would show the titles inside the SVGs.
const logoStyle = css({ flexShrink: "0", width: "6", height: "6", pointerEvents: "none" });
const codexStyle = cx(logoStyle, css({ fill: "currentColor" }));
const grokStyle = cx(logoStyle, css({ "& path": { fill: "currentColor" } }));

const logos = {
  antigravity: <Antigravity className={logoStyle} aria-hidden="true" />,
  chatgpt: <OpenAI className={logoStyle} aria-hidden="true" />,
  claude: <Claude className={logoStyle} aria-hidden="true" />,
  "claude-code": <ClaudeCode className={logoStyle} aria-hidden="true" />,
  codex: <Codex className={codexStyle} aria-hidden="true" />,
  gemini: <Gemini className={logoStyle} aria-hidden="true" />,
  goose: <Goose className={logoStyle} aria-hidden="true" />,
  "grok-bot": <Grok className={grokStyle} aria-hidden="true" />,
  "grok-build": <Cursor variant="mono" className={logoStyle} aria-hidden="true" />,
  opencode: <Opencode className={logoStyle} aria-hidden="true" />,
  "vs-code": <VsCode className={logoStyle} aria-hidden="true" />,
} satisfies Record<SupportedAppId, ReactNode>;

export const AppLogo = ({ app }: { app: SupportedAppId }) => logos[app];
