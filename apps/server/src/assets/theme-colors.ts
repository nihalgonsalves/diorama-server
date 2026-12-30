import tokens from "@diorama-server/design-tokens/tokens.css?raw";
import { z } from "zod";

/** Manifests and `theme-color` can't use CSS variables. */
const barColors = /--color-background-bar: light-dark\((oklch\([^)]+\)), (oklch\([^)]+\))\);/;

const [, light, dark] = z.tuple([z.string(), z.string(), z.string()]).parse(barColors.exec(tokens));

export const themeColors = { light, dark };
