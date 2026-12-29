export const dataQuotas = {
  maxDocuments: 10_000,
  maxBytes: 64 * 1024 * 1024,
  writes: { count: 600, perAuthor: 300, per: Temporal.Duration.from({ minutes: 1 }) },
};

export type DataUsage = { documents: number; bytes: number };

/** The check refuses only growth. A diorama over its quota can still delete and shrink documents. */
export const exceedsQuota = (before: DataUsage, after: DataUsage) =>
  (after.documents > dataQuotas.maxDocuments && after.documents > before.documents) ||
  (after.bytes > dataQuotas.maxBytes && after.bytes > before.bytes);

export const queryLimits = { perPerson: 2, maxBytes: 4 * 1024 * 1024 };
