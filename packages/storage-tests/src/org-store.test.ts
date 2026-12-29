import { expect, it } from "vitest";

import { useFreshStorage } from "./test-storage.ts";

const inFreshStorage = useFreshStorage();
const inContestedStorage = useFreshStorage();

it("replicas starting together create one org, and a restart finds it and updates its name", async () => {
  const store = inFreshStorage().orgs;
  const started = await Promise.all(
    Array.from({ length: 5 }, async () => store.ensureSingleOrg({ slug: "acme", name: "Acme" })),
  );
  const id = started[0]?.id;
  expect(new Set(started.map((org) => org.id))).toStrictEqual(new Set([id]));

  await expect(store.ensureSingleOrg({ slug: "acme", name: "Acme Inc" })).resolves.toStrictEqual({
    id,
    slug: "acme",
    name: "Acme Inc",
  });
  await expect(store.ensureSingleOrg({ slug: "other", name: "Other" })).rejects.toThrow(
    /belongs to the organization "acme"/,
  );
});

it("replicas with different slugs starting together can't create two orgs", async () => {
  const store = inContestedStorage().orgs;
  const started = await Promise.allSettled(
    ["one", "two", "three", "four", "five"].map(async (slug) =>
      store.ensureSingleOrg({ slug, name: slug }),
    ),
  );
  expect(started.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
});
