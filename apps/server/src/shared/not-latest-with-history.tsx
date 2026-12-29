"use client";

import { History } from "lucide-react";

import { cx } from "#styled-system/css";
import { button } from "#styled-system/recipes";

import { iconStyle } from "./icon.ts";
import { Tooltip } from "./tooltip.tsx";
import { useIsHydrated } from "./use-is-hydrated.ts";

export const NotLatestWithHistory = ({
  label,
  className,
  showHistory,
}: {
  label: string;
  className: string;
  showHistory: () => void;
}) => {
  const isHydrated = useIsHydrated();
  return (
    <Tooltip label={label}>
      <button
        type="button"
        className={cx(button({ size: "icon", variant: "ghost" }), className)}
        aria-label={label}
        aria-haspopup="dialog"
        disabled={!isHydrated}
        onClick={showHistory}
      >
        <History className={iconStyle} />
      </button>
    </Tooltip>
  );
};
