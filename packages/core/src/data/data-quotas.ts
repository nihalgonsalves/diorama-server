export const dataQuotas = {
  maxDocuments: 10_000,
  maxBytes: 64 * 1024 * 1024,
  perPerson: { maxDocuments: 1000, maxBytes: 8 * 1024 * 1024 },
  writes: { count: 600, perAuthor: 300, per: Temporal.Duration.from({ minutes: 1 }) },
};

export type DataUsage = { documents: number; bytes: number };

/** The check refuses only growth. Whoever is over a quota can still delete and shrink documents. */
export const exceedsQuota = (
  { maxDocuments, maxBytes }: { maxDocuments: number; maxBytes: number },
  before: DataUsage,
  after: DataUsage,
) =>
  (after.documents > maxDocuments && after.documents > before.documents) ||
  (after.bytes > maxBytes && after.bytes > before.bytes);

export const queryLimits = { perPerson: 2, maxBytes: 4 * 1024 * 1024 };
