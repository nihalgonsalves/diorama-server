const mebibyte = 1024 ** 2;

export const personalOrgLimits = {
  maxFileBytes: 1024 * mebibyte,
  minCountedFileBytes: 4096,
  maxDataBytes: 256 * mebibyte,
  publishes: { count: 500, per: Temporal.Duration.from({ hours: 24 }) },
};
