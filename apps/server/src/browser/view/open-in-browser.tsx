import { useAtomValue } from "jotai";
import { ExternalLink } from "lucide-react";

import { button } from "#styled-system/recipes";

import { iconStyle } from "../../shared/icon.ts";
import { Tooltip } from "../../shared/tooltip.tsx";

import { openThroughHost } from "./host-refusal.tsx";
import { hostCapabilitiesAtom } from "./state.ts";

const label = "Open in the browser";

/**
 * Through the host where it opens links. Otherwise a link to the URL: host sandboxes may block it
 * from opening, but it can still be copied. `icon` for a top bar; otherwise text showing the URL.
 */
export const OpenInBrowser = ({ url, icon = false }: { url: string; icon?: boolean }) => {
  const canOpenLinks = useAtomValue(hostCapabilitiesAtom)?.openLinks !== undefined;
  if (icon) {
    const className = button({ size: "icon", variant: "ghost" });
    const glyph = <ExternalLink className={iconStyle} />;
    return (
      <Tooltip label={canOpenLinks ? label : url}>
        {canOpenLinks ? (
          <button
            type="button"
            className={className}
            aria-label={label}
            onClick={() => {
              openThroughHost(url);
            }}
          >
            {glyph}
          </button>
        ) : (
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className={className}
            aria-label={label}
          >
            {glyph}
          </a>
        )}
      </Tooltip>
    );
  }
  return canOpenLinks ? (
    <button
      type="button"
      className={button()}
      onClick={() => {
        openThroughHost(url);
      }}
    >
      {label}
    </button>
  ) : (
    <span>
      Open it in the browser:{" "}
      <a href={url} target="_blank" rel="noopener noreferrer">
        {url}
      </a>
    </span>
  );
};
