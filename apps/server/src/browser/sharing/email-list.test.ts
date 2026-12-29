import { expect, it } from "vitest";

import { splitEmails } from "./email-list.ts";

it("splits pasted lists, with names and repeats", () => {
  const pasted = `a@example.com, b@example.com;c@example.com d@example.com
    "e@example.com";"f@example.com", G <g@example.com> H <h@example.com>
    "Doe, Jo" <jo@example.com>, Al B < al@example.com >, A@example.com, , bob, x@y, Cy <cy>`;
  expect(splitEmails(pasted)).toStrictEqual({
    emails: [
      "A@example.com",
      "b@example.com",
      "c@example.com",
      "d@example.com",
      "e@example.com",
      "f@example.com",
      "g@example.com",
      "h@example.com",
      "jo@example.com",
      "al@example.com",
    ],
    malformed: ["bob", "x@y", "Cy <cy>"],
  });
});
