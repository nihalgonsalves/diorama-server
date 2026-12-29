import { ExternalLink } from "lucide-react";
import { useState } from "react";

import { css, cx } from "#styled-system/css";
import { flex } from "#styled-system/patterns";
import { button } from "#styled-system/recipes";

import { useIsHydrated } from "../../shared/use-is-hydrated.ts";
import { CopyAddress } from "../copy-address.tsx";

import { ConnectChatGpt } from "./connect-chatgpt.tsx";

const styles = {
  connect: flex({ direction: "column", gap: "3", marginTop: "3" }),
  chips: flex({ wrap: "wrap", align: "center", gap: "2" }),
  label: css({ color: "text-secondary", fontSize: "text-xs", lineHeight: "text-xs" }),
  chip: cx(button(), css({ borderRadius: "full", fontSize: "text-xs", lineHeight: "text-xs" })),
  chipIcon: css({ width: "3", height: "3", strokeWidth: "thick" }),
};

const claudeConnectUrl = (appName: string, mcpUrl: string) => {
  const url = new URL("https://claude.ai/customize/connectors");
  url.search = new URLSearchParams({
    modal: "add-custom-connector",
    connectorName: appName,
    connectorUrl: mcpUrl,
    open_in_browser: "1",
  }).toString();
  return url.href;
};

export const ConnectApp = ({ appName, mcpUrl }: { appName: string; mcpUrl: string }) => {
  const isHydrated = useIsHydrated();
  const [showsChatGptSteps, setShowsChatGptSteps] = useState(false);
  return (
    <div className={styles.connect}>
      <div className={styles.chips}>
        <span className={styles.label}>Connect an app:</span>
        <a
          className={styles.chip}
          href={claudeConnectUrl(appName, mcpUrl)}
          target="_blank"
          rel="noopener noreferrer"
        >
          Claude
          <ExternalLink className={styles.chipIcon} aria-hidden="true" />
        </a>
        <button
          type="button"
          className={styles.chip}
          disabled={!isHydrated}
          onClick={() => {
            setShowsChatGptSteps(true);
          }}
        >
          ChatGPT
        </button>
      </div>
      <CopyAddress address={mcpUrl} />
      {showsChatGptSteps && (
        <ConnectChatGpt
          mcpUrl={mcpUrl}
          onClose={() => {
            setShowsChatGptSteps(false);
          }}
        />
      )}
    </div>
  );
};
