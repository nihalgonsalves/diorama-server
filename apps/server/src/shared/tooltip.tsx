"use client";

import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip";
import type { ReactElement, ReactNode } from "react";

import { css, cx } from "#styled-system/css";

import { surfaceStyle } from "./popover.ts";

const popupStyle = cx(
  surfaceStyle,
  css({
    maxWidth: "[20rem]",
    paddingBlock: "1",
    paddingInline: "2",
    fontSize: "text-xs",
    lineHeight: "text-xs",
  }),
);

/** Hover and focus only: touch screens never show it, so it mustn't hold anything needed. */
export const Tooltip = ({ label, children }: { label: ReactNode; children: ReactElement }) => (
  <BaseTooltip.Root>
    <BaseTooltip.Trigger render={children} />
    <BaseTooltip.Portal>
      <BaseTooltip.Positioner sideOffset={4}>
        <BaseTooltip.Popup className={popupStyle}>{label}</BaseTooltip.Popup>
      </BaseTooltip.Positioner>
    </BaseTooltip.Portal>
  </BaseTooltip.Root>
);
