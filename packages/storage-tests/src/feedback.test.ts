import { deleteRequestedAccounts } from "@diorama-server/core/auth/delete-requested-accounts";
import {
  keepFeedbackDetailsFor,
  type NewFeedback,
} from "@diorama-server/core/feedback/feedback-store";
import { createTestOrg, signInTestMember } from "@diorama-server/core/testing";
import { beforeEach, expect, it } from "vitest";

import { useFreshStorage } from "./test-storage.ts";

const storage = useFreshStorage();

const reportOf = (summary: string): NewFeedback => ({
  serverVersion: "1.0.0",
  clientName: "Test app",
  clientVersion: "2.0.0",
  clientCapabilities: ["form-prompts"],
  report: { type: "agent", kind: "broken", summary, impact: "minor", tool: "open_diorama" },
});

const viewReport = {
  ...reportOf(""),
  report: {
    type: "view",
    view_error: "frame-origin-refused",
    note: "It was blank",
    diagnostics: {
      host_name: "Claude",
      host_version: null,
      host_capabilities: ["serverTools", "openLinks"],
      display_mode: "inline",
      theme: "dark",
      view_width: 600,
      view_height: 400,
      user_agent: "test/1",
      framed_in: ["https://claudemcpcontent.com", "https://claude.ai"],
    },
  },
} satisfies NewFeedback;

const details = {
  details: "My page about tea",
  note: "Only since today",
  userAgent: "test/1",
};

const allReports = async () => storage().feedback.list({ limit: 10, offset: 0 });

const signIn = async () =>
  signInTestMember(storage(), await createTestOrg(storage(), "personal"), {
    subject: crypto.randomUUID(),
    name: "Alice",
    email: "alice@example.com",
  });

beforeEach(async () => {
  const { feedback } = storage();
  for (const { id } of await feedback.list({ limit: 100, offset: 0 })) await feedback.delete(id);
});

it("lists the newest reports first, in pages", async () => {
  const { feedback, rows } = storage();
  const ids = [];
  for (const [index, summary] of ["First", "Second", "Third"].entries()) {
    const id = await feedback.save(reportOf(summary));
    await rows.update(
      "feedbackReports",
      { id },
      { createdAt: Temporal.Now.instant().subtract({ minutes: 10 - index }) },
    );
    ids.push(id);
  }
  const listed = await allReports();
  expect(listed.map(({ id }) => id)).toStrictEqual(ids.toReversed());
  expect(listed[0]).toMatchObject({ ...reportOf("Third"), shared: undefined });
  const second = await feedback.list({ limit: 1, offset: 1 });
  expect(second.map(({ id }) => id)).toStrictEqual([ids[1]]);
});

it("keeps what a view reports, and lists reports by type, in pages", async () => {
  const { feedback } = storage();
  const firstView = await feedback.save(viewReport);
  const agent = await feedback.save(reportOf("Broken"));
  const secondView = await feedback.save(viewReport);
  const idsOf = async (page: Parameters<typeof feedback.list>[0]) =>
    (await feedback.list(page)).map(({ id }) => id).toSorted();

  await expect(feedback.list({ type: "view", limit: 10, offset: 0 })).resolves.toMatchObject([
    viewReport,
    viewReport,
  ]);
  await expect(idsOf({ type: "view", limit: 10, offset: 0 })).resolves.toStrictEqual(
    [firstView, secondView].toSorted(),
  );
  await expect(idsOf({ type: "view", limit: 10, offset: 1 })).resolves.toHaveLength(1);
  await expect(idsOf({ type: "agent", limit: 10, offset: 0 })).resolves.toStrictEqual([agent]);
  await expect(idsOf({ limit: 10, offset: 0 })).resolves.toHaveLength(3);
});

it("attaches details once, and only to a report that exists", async () => {
  const { feedback } = storage();
  const person = await signIn();
  const id = await feedback.save(reportOf("Broken"));

  await expect(feedback.attachDetails(crypto.randomUUID(), person.id, details)).resolves.toBe(
    "report-missing",
  );
  await expect(feedback.attachDetails(id, person.id, details)).resolves.toBe("attached");
  await expect(
    feedback.attachDetails(id, person.id, { ...details, details: "Other" }),
  ).resolves.toBe("already-attached");

  const [listed] = await allReports();
  expect(listed?.shared).toMatchObject({ ...details, name: "Alice", email: "alice@example.com" });
  const remaining = Temporal.Now.instant().until(listed?.shared?.expiresAt ?? "");
  expect(remaining.total("days")).toBeCloseTo(keepFeedbackDetailsFor.total("days"), 1);
});

it("keeps unknown client capabilities apart from none", async () => {
  const { feedback } = storage();
  const none = await feedback.save({ ...reportOf("None"), clientCapabilities: [] });
  const unknown = await feedback.save({ ...reportOf("Unknown"), clientCapabilities: null });
  const listed = await allReports();
  expect(listed.find(({ id }) => id === none)?.clientCapabilities).toStrictEqual([]);
  expect(listed.find(({ id }) => id === unknown)?.clientCapabilities).toBeNull();
});

it("keeps details without a note", async () => {
  const { feedback } = storage();
  const person = await signIn();
  const id = await feedback.save(reportOf("Broken"));
  await feedback.attachDetails(id, person.id, { ...details, note: null });
  await expect(allReports()).resolves.toMatchObject([{ id, shared: { ...details, note: null } }]);
});

it("deleting a report deletes its details", async () => {
  const { feedback, rows } = storage();
  const person = await signIn();
  const id = await feedback.save(reportOf("Broken"));
  await feedback.attachDetails(id, person.id, details);
  await feedback.delete(id);
  await expect(allReports()).resolves.toStrictEqual([]);
  await expect(rows.find("feedbackDetails", { reportId: id })).resolves.toStrictEqual([]);
});

it("expired details are hidden, then deleted, and the report stays", async () => {
  const { feedback, rows } = storage();
  const person = await signIn();
  const id = await feedback.save(reportOf("Broken"));
  await feedback.attachDetails(id, person.id, details);
  await feedback.deleteExpired();
  await expect(rows.find("feedbackDetails", { reportId: id })).resolves.toHaveLength(1);

  await rows.update(
    "feedbackDetails",
    { reportId: id },
    { expiresAt: Temporal.Now.instant().subtract({ seconds: 1 }) },
  );
  await expect(allReports()).resolves.toMatchObject([{ id, shared: undefined }]);
  await feedback.deleteExpired();
  await expect(rows.find("feedbackDetails", { reportId: id })).resolves.toStrictEqual([]);
  await expect(allReports()).resolves.toHaveLength(1);
});

it("deleting an account deletes the details it shared, and keeps the report", async () => {
  const { accountDeletions, feedback, rows } = storage();
  const person = await signIn();
  const id = await feedback.save(reportOf("Broken"));
  await feedback.attachDetails(id, person.id, details);

  await accountDeletions.request(person.id);
  await rows.update(
    "accountDeletions",
    { userId: person.id },
    { requestedAt: Temporal.Now.instant().subtract({ hours: 1 }) },
  );
  await expect(deleteRequestedAccounts(storage())).resolves.toStrictEqual([]);
  await expect(rows.find("users", { id: person.id })).resolves.toStrictEqual([]);
  await expect(rows.find("feedbackDetails", { reportId: id })).resolves.toStrictEqual([]);
  await expect(allReports()).resolves.toMatchObject([{ id, shared: undefined }]);
});
