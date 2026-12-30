import { collectionOf, type Query } from "@diorama-server/protocol/data";

import type { ChangeFeed } from "../changes/change-feed.ts";
import { watchChanges } from "../changes/watch.ts";

import type { DataAccess } from "./data-rules.ts";
import type { DataStore, DocumentRead, QueryRead } from "./data-store.ts";

export type DataTarget = { path: string } | { query: Query };

export type DataSnapshot = DocumentRead | QueryRead;

/** Catches a feed that silently stopped. Long, as each recheck reads the data again. */
const dataRecheckInterval = Temporal.Duration.from({ minutes: 5 });

/**
 * Sends a snapshot, then another after each write that changes it. It also reads again after a gap
 * in change numbers or a reconnect.
 */
export const watchData = (
  { store, changes }: { store: DataStore; changes: ChangeFeed },
  access: DataAccess,
  target: DataTarget,
  {
    confirmAccess,
    onAccessChanged,
    onSnapshot,
    onError,
  }: {
    /** Runs after each read, so that nothing newer than the access is sent. */
    confirmAccess: () => Promise<"current" | "changed">;
    onAccessChanged: () => void;
    onSnapshot: (snapshot: DataSnapshot) => void;
    onError: (error: unknown) => void;
  },
) => {
  let lastSentChange: number | undefined;

  const touches = (path: string) =>
    "path" in target ? path === target.path : collectionOf(path) === target.query.collection;

  return watchChanges({
    changes,
    source: { subjectId: access.dioramaId, topic: "data" },
    recheckEvery: dataRecheckInterval,
    refresh: async (signal) => {
      const snapshot =
        "path" in target
          ? await store.get(access, target.path)
          : await store.query(access, target.query, { signal });
      if (snapshot.outcome === "read" && snapshot.seq === lastSentChange) return;
      if ((await confirmAccess()) === "changed") {
        onAccessChanged();
        return;
      }
      if (snapshot.outcome === "read") {
        lastSentChange = snapshot.seq;
      }
      onSnapshot(snapshot);
    },
    needsRefresh: ({ seq: changeSeq, paths }) => {
      if (lastSentChange === undefined || changeSeq <= lastSentChange) return false;
      if (changeSeq !== lastSentChange + 1 || paths === null || paths.some(touches)) return true;
      lastSentChange = changeSeq;
      return false;
    },
    onError,
  });
};
