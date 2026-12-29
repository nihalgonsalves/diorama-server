import { expect, it } from "vitest";

import { useFreshStorage } from "./test-storage.ts";

const inFreshStorage = useFreshStorage();
const inContestedStorage = useFreshStorage();
const inHostedStorage = useFreshStorage();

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
    kind: "team",
  });
  await expect(store.getOrg(id ?? "")).resolves.toMatchObject({ name: "Acme Inc" });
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

it("a database serves only the kind of orgs that it already has", async () => {
  const single = inFreshStorage().orgs;
  await single.ensureSingleOrg({ slug: "acme", name: "Acme" });
  await expect(single.ensureNoTeamOrgs()).rejects.toThrow(/"acme" .* ORG_MODE=single/);

  const hosted = inHostedStorage().orgs;
  await hosted.ensureNoTeamOrgs();
  const { principal } = await inHostedStorage().members.recordSignIn({
    org: { type: "personal" },
    identity: { issuer: "https://idp.example", subject: "a", emailVerified: false, groups: [] },
    orgRole: "admin",
    signedInAt: Temporal.Now.instant(),
  });
  await hosted.ensureNoTeamOrgs();
  await expect(hosted.ensureSingleOrg({ slug: "acme", name: "Acme" })).rejects.toThrow(
    /ORG_MODE=hosted/,
  );
  await expect(hosted.ensureSingleOrg({ slug: principal.orgSlug, name: "Acme" })).rejects.toThrow(
    /ORG_MODE=hosted/,
  );
});
