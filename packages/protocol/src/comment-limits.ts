/** Without zod, so the page runtime can share them. */
export const commentLimits = {
  maxBodyLength: 10_000,
  maxQuoteLength: 2_000,
  maxPartQuoteLength: 500,
  minGroupParts: 2,
  maxGroupParts: 20,
  maxContextLength: 64,
  maxSelectorLength: 1_024,
  maxLabelLength: 200,
};
