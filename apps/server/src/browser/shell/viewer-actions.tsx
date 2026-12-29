import { Link2 } from "lucide-react";

import { button } from "#styled-system/recipes";

import { iconStyle } from "../../shared/icon.ts";
import { Tooltip } from "../../shared/tooltip.tsx";
import { useIsHydrated } from "../../shared/use-is-hydrated.ts";
import { copyAppLink } from "../clipboard.ts";
import { CommentsBar } from "../comments/bar.tsx";

import { useWatchedDiorama } from "./viewer-context.ts";

const copyLinkLabel = "Copy link";

export const ViewerActions = () => {
  const { linkedPath } = useWatchedDiorama();
  const isHydrated = useIsHydrated();
  return (
    <Tooltip label={copyLinkLabel}>
      <button
        type="button"
        className={button({ size: "icon", variant: "ghost" })}
        aria-label={copyLinkLabel}
        disabled={!isHydrated}
        onClick={() => {
          copyAppLink(linkedPath);
        }}
      >
        <Link2 className={iconStyle} />
      </button>
    </Tooltip>
  );
};

export const ViewerComments = () => {
  const { lostAccess } = useWatchedDiorama();
  return lostAccess ? undefined : <CommentsBar />;
};
