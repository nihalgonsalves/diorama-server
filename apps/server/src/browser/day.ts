import { locale } from "../shared/locale.ts";

export const dayOf = (instant: Temporal.Instant, now: Temporal.Instant, timeZone: string) => {
  const day = instant.toZonedDateTimeISO(timeZone);
  return day.toLocaleString(locale, {
    day: "numeric",
    month: "short",
    ...(day.year !== now.toZonedDateTimeISO(timeZone).year && { year: "numeric" }),
  });
};

export const dayAndTimeOf = (
  instant: Temporal.Instant,
  now: Temporal.Instant,
  timeZone: string,
) => {
  const time = instant
    .toZonedDateTimeISO(timeZone)
    .toLocaleString(locale, { hour: "2-digit", minute: "2-digit" });
  return `${dayOf(instant, now, timeZone)}, ${time}`;
};
