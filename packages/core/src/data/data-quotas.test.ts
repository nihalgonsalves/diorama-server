import { describe, expect, it } from "vitest";

import { dataQuotas, exceedsQuota } from "./data-quotas.ts";

describe("exceedsQuota", () => {
  it("refuses growth past the quota, but not shrinking while over it", () => {
    const over = { documents: dataQuotas.maxDocuments + 1, bytes: 0 };
    expect(exceedsQuota(dataQuotas, { documents: dataQuotas.maxDocuments, bytes: 0 }, over)).toBe(
      true,
    );
    expect(
      exceedsQuota(dataQuotas, { documents: dataQuotas.maxDocuments + 2, bytes: 0 }, over),
    ).toBe(false);
  });
});
