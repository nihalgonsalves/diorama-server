import { expect, it } from "vitest";

import { createInMemoryRateLimiter } from "./rate-limiter.ts";

it("lets a key through again once its window ends, without changing other keys' windows", () => {
  let now = 0;
  const limiter = createInMemoryRateLimiter(
    { count: 2, per: Temporal.Duration.from({ seconds: 1 }) },
    () => now,
  );
  const take = (key: string) => limiter.take(key);
  expect([take("alice"), take("alice"), take("alice")]).toStrictEqual([
    "taken",
    "taken",
    "rate-limited",
  ]);
  now = 500;
  expect([take("bob"), take("bob")]).toStrictEqual(["taken", "taken"]);
  now = 999;
  expect(take("alice")).toBe("rate-limited");
  now = 1000;
  expect([take("alice"), take("bob")]).toStrictEqual(["taken", "rate-limited"]);
});
