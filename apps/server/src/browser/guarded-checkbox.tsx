"use client";

import type { ComponentProps } from "react";

import { Checkbox } from "../shared/checkbox.tsx";

import { useStolenClickGuard } from "./use-stolen-click-guard.ts";

export const GuardedCheckbox = (props: Omit<ComponentProps<typeof Checkbox>, "disabled">) => (
  <Checkbox {...props} disabled={useStolenClickGuard() === "waiting"} />
);
