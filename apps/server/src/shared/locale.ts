export const locale = "en-GB";

const pluralRules = new Intl.PluralRules(locale);
const numberFormat = new Intl.NumberFormat(locale);

/** `en-GB` leaves out the Oxford comma. */
export const listFormat = new Intl.ListFormat("en-US", { type: "conjunction" });

type Forms = { one: string; other: string };

export const countOf = (count: number, { one, other }: Forms) =>
  `${numberFormat.format(count)} ${pluralRules.select(count) === "one" ? one : other}`;

export const daysOf = (duration: Temporal.Duration) =>
  countOf(duration.total("days"), { one: "day", other: "days" });
