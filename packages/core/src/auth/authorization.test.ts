import { expect, it } from "vitest";

import { type DioramaAccess, authorize } from "./authorization.ts";

const alice = {
  id: "01a28864-7f1a-7ec6-a718-13d14adf1e37",
  orgId: "01a28864-7f1a-7ec6-a718-13d14adf1e38",
};

const diorama = {
  id: "a1",
  orgId: alice.orgId,
  owner: { type: "person" as const, userId: alice.id },
  standing: { kind: "member" as const, userId: alice.id, sharedRoles: [] },
};

const requiresPublish = (access: DioramaAccess<"publish"> | undefined) => access?.action;

it("access can't be copied, made up or used for another action", () => {
  const access = authorize(alice, "publish", diorama);
  if (access.outcome !== "allowed") throw new Error("Refused");
  const readAccess = authorize(alice, "read", diorama);
  if (readAccess.outcome !== "allowed") throw new Error("Refused");

  expect(requiresPublish(access)).toBe("publish");
  // @ts-expect-error -- a copy could name another diorama
  requiresPublish({ ...access, dioramaId: "a2" }); // oxlint-disable-line typescript/no-misused-spread -- what this refuses
  // @ts-expect-error -- only `authorize` makes access
  requiresPublish({
    outcome: "allowed",
    action: "publish",
    diorama,
    dioramaId: "a1",
    principal: alice,
    role: "owner",
  });
  // @ts-expect-error -- reading doesn't allow publishing
  requiresPublish(readAccess);
});
