import type { OrgMember, OrgRole } from "@diorama-server/core/auth/principal";
import type { ChangeSource } from "@diorama-server/core/changes/change-feed";
import type { AudienceAtTheTime } from "@diorama-server/core/orgs/org-events";
import { memberSpaceLimit } from "@diorama-server/core/orgs/space-service";
import type {
  SpaceAudience,
  SpaceChange,
  SpaceSettings,
} from "@diorama-server/core/orgs/space-store";
import {
  createTestOrg,
  createTestServices,
  publishTestPage,
  signInTestMember,
} from "@diorama-server/core/testing";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { z } from "zod";

import { useFreshStorage } from "./test-storage.ts";

const storage = useFreshStorage();

const notFound = { outcome: "not-found" };
const saved = { outcome: "saved" };
const everyone = { type: "everyone" } as const;

const signIn = async (
  orgId: string,
  subject: string,
  { groups = [], orgRole = "member" }: { groups?: string[]; orgRole?: OrgRole } = {},
) =>
  signInTestMember(storage(), orgId, {
    subject: `${subject}-${orgId}`,
    name: subject,
    groups,
    orgRole,
  });

const audienceOf = async (orgId: string, name: string): Promise<SpaceAudience> => {
  const [group] = await storage().rows.find("groups", { orgId, name });
  return { type: "group", groupId: z.string().parse(group?.["id"]) };
};

const spacesFor = (
  principal: OrgMember,
  { orgRole = "admin", orgId = principal.orgId }: { orgRole?: OrgRole; orgId?: string } = {},
) => createTestServices(storage()).spacesFor({ principal, orgRole }, orgId);

const listFor = async (admin: OrgMember) => {
  const listed = await spacesFor(admin).list("all");
  if (listed.outcome !== "listed") throw new Error("The admin can't list the spaces");
  return listed;
};

const eventsFor = async (admin: OrgMember) => {
  const listed = await spacesFor(admin).listEvents({ limit: 50, offset: 0 });
  if (listed.outcome !== "listed") throw new Error("The admin can't read the log");
  return listed.events;
};

const createSpace = async (admin: OrgMember, settings: SpaceSettings) => {
  const id = crypto.randomUUID();
  await expect(spacesFor(admin).create(id, settings)).resolves.toStrictEqual(saved);
  return id;
};

const publishInSpace = async (author: OrgMember, spaceId: string) => {
  const { id } = await publishTestPage(storage(), author);
  await storage().rows.update("dioramas", { id }, { ownerId: null, spaceId });
  return id;
};

const roleOf = async (principal: OrgMember, dioramaId: string) =>
  (await createTestServices(storage()).dioramasFor(principal).view(dioramaId))?.role;

const setUp = async () => {
  const orgId = await createTestOrg(storage());
  const [admin, designer, engineer] = await Promise.all([
    signIn(orgId, "admin", { groups: ["leads"], orgRole: "admin" }),
    signIn(orgId, "designer", { groups: ["design"] }),
    signIn(orgId, "engineer", { groups: ["engineering"] }),
  ]);
  const [design, engineering, leads] = await Promise.all([
    audienceOf(orgId, "design"),
    audienceOf(orgId, "engineering"),
    audienceOf(orgId, "leads"),
  ]);
  const settings = { name: "Handbook", audience: design };
  const spaceId = await createSpace(admin, settings);
  const change = async (to: Omit<SpaceChange, "spaceId">) =>
    spacesFor(admin).change({ spaceId, ...to });
  return {
    orgId,
    admin,
    designer,
    engineer,
    design,
    engineering,
    leads,
    settings,
    spaceId,
    change,
  };
};

const groupOf = (audience: SpaceAudience) =>
  audience.type === "group" ? { id: audience.groupId } : {};

describe("an admin", () => {
  it("lists the spaces, and the groups with members or a space", async () => {
    const { orgId, admin, designer, design, leads, spaceId } = await setUp();
    await publishInSpace(designer, spaceId);
    const deleted = await publishInSpace(designer, spaceId);
    await storage().rows.update("dioramas", { id: deleted }, { deletedAt: Temporal.Now.instant() });
    await Promise.all([signIn(orgId, "designer"), signIn(orgId, "engineer")]);
    await signIn(await createTestOrg(storage()), "stranger", { groups: ["theirs"] });

    await expect(listFor(admin)).resolves.toMatchObject({
      people: 3,
      groups: [
        { ...groupOf(design), name: "design", people: 0, includesReader: false },
        { ...groupOf(leads), name: "leads", people: 1, includesReader: true },
      ],
      spaces: [{ id: spaceId, name: "Handbook", audience: design, dioramas: 1 }],
    });
  });

  it("changes only what a change names, and records only what differs", async () => {
    const { admin, engineering, spaceId, change } = await setUp();
    await expect(change({ audience: engineering })).resolves.toStrictEqual(saved);
    await expect(change({ name: "Docs" })).resolves.toStrictEqual(saved);
    await expect(change({ name: "Docs", audience: engineering })).resolves.toStrictEqual(saved);
    await expect(listFor(admin)).resolves.toMatchObject({
      spaces: [{ id: spaceId, name: "Docs", audience: engineering }],
    });
    await expect(eventsFor(admin)).resolves.toHaveLength(3);
  });

  it("creates one space when the same creation arrives twice, and never changes an existing one", async () => {
    const { admin, design, engineering } = await setUp();
    const id = crypto.randomUUID();
    const settings = { name: "Notes", audience: design };
    await Promise.all([
      expect(spacesFor(admin).create(id, settings)).resolves.toStrictEqual(saved),
      expect(spacesFor(admin).create(id, settings)).resolves.toStrictEqual(saved),
    ]);
    await expect(eventsFor(admin)).resolves.toHaveLength(2);

    const later = { name: "Docs", audience: engineering };
    await expect(spacesFor(admin).create(id, later)).resolves.toStrictEqual(notFound);
    const { spaces } = await listFor(admin);
    expect(spaces).toHaveLength(2);
    expect(spaces).toContainEqual({ id, ...settings, dioramas: 0 });
  });

  it("can't use another org's group or space", async () => {
    const { admin, change, design } = await setUp();
    const other = await setUp();
    const theirs = { name: "Theirs", audience: other.design };

    await expect(spacesFor(admin).create(crypto.randomUUID(), theirs)).resolves.toStrictEqual(
      notFound,
    );
    await expect(
      spacesFor(admin).create(other.spaceId, { name: "Mine", audience: design }),
    ).resolves.toStrictEqual(notFound);
    await expect(change({ audience: other.design })).resolves.toStrictEqual(notFound);
    await expect(
      spacesFor(admin).change({
        spaceId: other.spaceId,
        name: "Mine",
        audience: design,
      }),
    ).resolves.toStrictEqual(notFound);
    await expect(eventsFor(admin)).resolves.toHaveLength(1);
    await expect(eventsFor(other.admin)).resolves.toHaveLength(1);
  });
});

it("only a team org's admin reads and changes its spaces, and reads its log", async () => {
  const { orgId, engineer, spaceId } = await setUp();
  const { admin: otherAdmin } = await setUp();
  const personalOrgId = await createTestOrg(storage(), "personal");
  const owner = await signIn(personalOrgId, "owner", { orgRole: "admin" });
  const change = { spaceId, name: "New" };
  const page = { limit: 1, offset: 0 };

  const refused = [
    spacesFor(engineer, { orgRole: "member" }),
    spacesFor(otherAdmin, { orgId }),
    spacesFor(owner),
  ];
  for (const spaces of refused) {
    await expect(spaces.authorizeAdmin()).resolves.toBe("refused");
    await expect(spaces.list("all")).resolves.toStrictEqual(notFound);
    await expect(spaces.listEvents(page)).resolves.toStrictEqual(notFound);
    await expect(spaces.change(change)).resolves.toStrictEqual(notFound);
  }
});

const usableBy = async (member: OrgMember) =>
  spacesFor(member, { orgRole: "member" }).list("usable");

describe("a member", () => {
  it("creates spaces for everyone or for a group of their own", async () => {
    const { admin, designer, design, engineering } = await setUp();
    const spaces = spacesFor(designer, { orgRole: "member" });
    const created = [
      { id: crypto.randomUUID(), name: "Notes", audience: design },
      { id: crypto.randomUUID(), name: "Town hall", audience: everyone },
    ];
    for (const { id, ...settings } of created) {
      await expect(spaces.create(id, settings)).resolves.toStrictEqual(saved);
    }
    await expect(
      spaces.create(crypto.randomUUID(), { name: "Theirs", audience: engineering }),
    ).resolves.toStrictEqual(notFound);

    await expect(listFor(admin)).resolves.toMatchObject({
      spaces: [{ name: "Handbook" }, ...created],
    });
    await expect(eventsFor(admin)).resolves.toMatchObject([
      { actor: { id: designer.id }, detail: { type: "space-created", name: "Town hall" } },
      { actor: { id: designer.id }, detail: { type: "space-created", name: "Notes" } },
      { actor: { id: admin.id } },
    ]);
  });

  it("can't change an existing space by creating it again", async () => {
    const { admin, designer, settings, spaceId } = await setUp();
    const spaces = spacesFor(designer, { orgRole: "member" });
    await expect(
      spaces.create(spaceId, { name: "Mine", audience: everyone }),
    ).resolves.toStrictEqual(notFound);
    await expect(listFor(admin)).resolves.toMatchObject({ spaces: [{ id: spaceId, ...settings }] });
  });

  it("creates a limited number of spaces an hour, but can always retry one", async () => {
    const { admin, designer } = await setUp();
    const spaces = spacesFor(designer, { orgRole: "member" });
    const ids = Array.from({ length: memberSpaceLimit.count + 2 }, () => crypto.randomUUID());
    const settingsOf = (id: string) => ({ name: id, audience: everyone });
    const results = await Promise.all(
      ids.map(async (id) => ({
        id,
        outcome: (await spaces.create(id, settingsOf(id))).outcome,
      })),
    );
    const created = results.filter(({ outcome }) => outcome === "saved");
    expect(created).toHaveLength(memberSpaceLimit.count);
    expect(results.filter(({ outcome }) => outcome === "rate-limited")).toHaveLength(2);

    const id = created[0]?.id ?? "";
    await expect(spaces.create(id, settingsOf(id))).resolves.toStrictEqual(saved);
    await expect(
      spacesFor(admin).create(crypto.randomUUID(), { name: "More", audience: everyone }),
    ).resolves.toStrictEqual(saved);
  });

  it("lists only the spaces they can use, and only their own groups", async () => {
    const { admin, designer, engineer, design, engineering, spaceId } = await setUp();
    const openId = await createSpace(admin, { name: "Town hall", audience: everyone });
    await expect(usableBy(designer)).resolves.toMatchObject({
      people: 3,
      groups: [{ ...groupOf(design), people: 1, includesReader: true }],
      spaces: [{ id: spaceId }, { id: openId }],
    });
    await expect(usableBy(engineer)).resolves.toMatchObject({
      groups: [groupOf(engineering)],
      spaces: [{ id: openId }],
    });
  });

  it("finds no spaces in a personal org or in another org", async () => {
    const { orgId, settings } = await setUp();
    const { designer: stranger } = await setUp();
    const personalOrgId = await createTestOrg(storage(), "personal");
    const owner = await signIn(personalOrgId, "owner", { orgRole: "admin" });
    for (const spaces of [spacesFor(stranger, { orgId, orgRole: "member" }), spacesFor(owner)]) {
      await expect(spaces.list("usable")).resolves.toStrictEqual(notFound);
      await expect(spaces.create(crypto.randomUUID(), settings)).resolves.toStrictEqual(notFound);
    }
  });
});

const listen = async (source: ChangeSource) => {
  const heard = vi.fn<() => void>();
  const opened = Promise.withResolvers<undefined>();
  const subscription = storage().changes.subscribe(source, {
    onChange: heard,
    onOpen: () => {
      opened.resolve(undefined);
    },
  });
  onTestFinished(async () => subscription[Symbol.asyncDispose]());
  await opened.promise;
  return heard;
};

describe("a changed audience", () => {
  it("opens and closes every diorama of the space at once", async () => {
    const { designer, engineer, engineering, spaceId, change } = await setUp();
    const dioramaIds = [
      await publishInSpace(designer, spaceId),
      await publishInSpace(designer, spaceId),
    ];
    const outside = await publishTestPage(storage(), designer);
    const vote = { op: "set", path: "votes/a", data: { choice: 1 }, ifVersion: null } as const;
    const write = async (principal: OrgMember, dioramaId: string) =>
      createTestServices(storage())
        .dataFor(principal)
        .write(dioramaId, { writes: [vote] });
    for (const id of dioramaIds) await expect(roleOf(designer, id)).resolves.toBe("manager");

    await expect(change({ audience: engineering })).resolves.toStrictEqual(saved);

    for (const id of dioramaIds) {
      await expect(roleOf(designer, id)).resolves.toBeUndefined();
      await expect(write(designer, id)).resolves.toMatchObject(notFound);
      await expect(roleOf(engineer, id)).resolves.toBe("manager");
    }
    await expect(roleOf(designer, outside.id)).resolves.toBe("owner");
  });

  it("is heard by each open diorama of the space and by the library", async () => {
    const { orgId, designer, spaceId, change } = await setUp();
    const inSpace = [
      await publishInSpace(designer, spaceId),
      await publishInSpace(designer, spaceId),
    ];
    const { id: outsideId } = await publishTestPage(storage(), designer);
    const [library, outside, ...dioramas] = await Promise.all([
      listen({ subjectId: orgId, topic: "org-library" }),
      listen({ subjectId: outsideId, topic: "access" }),
      ...inSpace.map(async (subjectId) => listen({ subjectId, topic: "access" })),
    ]);
    library.mockClear();

    await change({ audience: everyone });
    await vi.waitFor(() => {
      for (const heard of [library, ...dioramas]) expect(heard).toHaveBeenCalled();
    });
    expect(outside).not.toHaveBeenCalled();
  });
});

const nameOf = (audience: AudienceAtTheTime) =>
  audience.type === "group" ? audience.name : audience.type;

describe("the log", () => {
  it("keeps the old space and group names, and outlives its actor's account", async () => {
    const { orgId, admin, engineering, spaceId, change } = await setUp();
    await change({ name: "Docs", audience: engineering });
    await change({ name: "Docs" });
    await storage().rows.update("groups", { orgId, name: "design" }, { name: "designers" });

    const events = await eventsFor(admin);
    expect(events.map(({ actor }) => actor?.name)).toStrictEqual(["admin", "admin", "admin"]);
    const design = { type: "group", name: "design" };
    expect(events.map(({ detail }) => detail)).toStrictEqual([
      {
        type: "space-audience-changed",
        spaceId,
        name: "Docs",
        from: design,
        to: { type: "group", name: "engineering" },
        actorGainedAccess: false,
      },
      { type: "space-renamed", spaceId, from: "Handbook", to: "Docs" },
      { type: "space-created", spaceId, name: "Handbook", audience: design },
    ]);

    const successor = await signIn(orgId, "successor", { orgRole: "admin" });
    await storage().rows.delete("users", { id: admin.id });
    const kept = await eventsFor(successor);
    expect(kept.map(({ id }) => id)).toStrictEqual(events.map(({ id }) => id));
    expect(kept.map(({ actor }) => actor)).toStrictEqual(events.map(() => undefined));
  });

  it("marks only a change that gives its admin access they didn't have", async () => {
    const { admin, design, leads, change } = await setUp();
    for (const audience of [leads, everyone, leads, design, everyone]) {
      await expect(change({ audience })).resolves.toStrictEqual(saved);
    }
    const changes = (await eventsFor(admin)).flatMap(({ detail }) =>
      detail.type === "space-audience-changed" ? [detail] : [],
    );
    expect(
      changes
        .map(
          ({ from, to, actorGainedAccess }) =>
            `${nameOf(from)} to ${nameOf(to)}: ${String(actorGainedAccess)}`,
        )
        .toSorted((one, other) => one.localeCompare(other)),
    ).toStrictEqual([
      "design to everyone: true",
      "design to leads: true",
      "everyone to leads: false",
      "leads to design: false",
      "leads to everyone: false",
    ]);
  });

  it("is listed newest first, a page at a time", async () => {
    const { admin, spaceId } = await setUp();
    for (const name of ["Second", "Third"]) {
      await new Promise((wake) => setTimeout(wake, 2));
      await createSpace(admin, { name, audience: everyone });
    }
    const pageAt = async (offset: number) => spacesFor(admin).listEvents({ limit: 2, offset });
    await expect(pageAt(0)).resolves.toMatchObject({
      events: [{ detail: { name: "Third" } }, { detail: { name: "Second" } }],
      hasNext: true,
    });
    await expect(pageAt(2)).resolves.toMatchObject({
      events: [{ detail: { spaceId } }],
      hasNext: false,
    });
  });
});
