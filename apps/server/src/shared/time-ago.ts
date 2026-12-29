import { locale } from "./locale.ts";
const units = [
  ["year", 365 * 24 * 60 * 60],
  ["month", 30 * 24 * 60 * 60],
  ["week", 7 * 24 * 60 * 60],
  ["day", 24 * 60 * 60],
  ["hour", 60 * 60],
  ["minute", 60],
] as const;

const relativeTime = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });

/** Times ahead of `now`, from a viewer's clock running behind, count as just now. */
export const timeAgo = (iso: string, now: Temporal.Instant) => {
  const seconds = now.since(Temporal.Instant.from(iso)).total("seconds");
  for (const [unit, size] of units) {
    if (seconds >= size) return relativeTime.format(-Math.round(seconds / size), unit);
  }
  return "just now";
};
