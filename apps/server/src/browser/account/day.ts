export const dayOf = (instant: Temporal.Instant, now: Temporal.Instant, timeZone: string) => {
  const day = instant.toZonedDateTimeISO(timeZone);
  return day.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    ...(day.year !== now.toZonedDateTimeISO(timeZone).year && { year: "numeric" }),
  });
};
