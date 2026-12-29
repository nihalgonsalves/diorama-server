import { expect, it } from "vitest";

import type { Authorship } from "../../shared/untrusted.ts";

import { createAuthorshipCheck } from "./page-authorship.ts";

it("a call during a request gets the answer of a later request, which other calls share", async () => {
  const requests: PromiseWithResolvers<Authorship>[] = [];
  const check = createAuthorshipCheck(async () => {
    const request = Promise.withResolvers<Authorship>();
    requests.push(request);
    return request.promise;
  });
  const answer = (index: number, authorship: Authorship) => requests[index]?.resolve(authorship);
  const own = { author: "Alice", mine: true };
  const others = { author: "Bob", mine: false };

  const before = check();
  await expect.poll(() => requests.length).toBe(1);
  const during = [check(), check()];
  answer(0, own);
  await expect(before).resolves.toStrictEqual(own);
  await expect.poll(() => requests.length).toBe(2);
  answer(1, others);
  await expect(Promise.all(during)).resolves.toStrictEqual([others, others]);
  expect(requests).toHaveLength(2);
});
