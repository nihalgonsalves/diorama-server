import Claude from "@thesvg/react/claude";
import Antigravity from "@thesvg/react/google-antigravity";
import Grok from "@thesvg/react/grok";
import Linear from "@thesvg/react/linear";
import Notion from "@thesvg/react/notion";
import OpenAI from "@thesvg/react/openai";
import { AppWindow } from "lucide-react";
import type { ReactNode } from "react";

import { css } from "#styled-system/css";

import type { RecognisedClient } from "../oauth/recognised-clients.ts";

const logoStyle = css({ width: "8", height: "8" });
// Its paths are black or white, whatever the theme.
const grokStyle = css({ width: "8", height: "8", "& path": { fill: "currentColor" } });

const logos = {
  antigravity: <Antigravity className={logoStyle} aria-hidden="true" />,
  chatgpt: <OpenAI className={logoStyle} aria-hidden="true" />,
  claude: <Claude className={logoStyle} aria-hidden="true" />,
  grok: <Grok className={grokStyle} aria-hidden="true" />,
  linear: <Linear variant="mono" className={logoStyle} aria-hidden="true" />,
  notion: <Notion variant="mono" className={logoStyle} aria-hidden="true" />,
  unrecognised: <AppWindow className={logoStyle} strokeWidth={1.5} aria-hidden="true" />,
} satisfies Record<RecognisedClient, ReactNode>;

export const ClientLogo = ({ client }: { client: RecognisedClient }) => logos[client];
