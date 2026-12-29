"use client";

import { button } from "#styled-system/recipes";

import { useStolenClickGuard } from "./use-stolen-click-guard.ts";

export const ApproveButton = () => (
  <button
    className={button({ variant: "primary" })}
    type="submit"
    name="decision"
    value="approve"
    disabled={useStolenClickGuard() === "waiting"}
  >
    Allow
  </button>
);
