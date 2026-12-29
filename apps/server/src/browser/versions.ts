import type { TypeId } from "@diorama-server/core/type-ids";

import type { VersionEntry } from "../shared/diorama-tools.ts";

export type ShownVersion = {
  versions: readonly VersionEntry[];
  shownId: TypeId<"ver">;
};

export type VersionSubmenuChoice = ShownVersion & { onPick: (version: VersionEntry) => void };

export type VersionChoice = VersionSubmenuChoice | (ShownVersion & { showHistory: () => void });

/** Whether the shown version isn't the newest, even where it's older than any listed. */
export const isBehindLatest = ({ versions: [latest], shownId }: ShownVersion) =>
  latest !== undefined && latest.id !== shownId;

export const linkedVersionId = (shown: ShownVersion | undefined) =>
  shown !== undefined && isBehindLatest(shown) ? shown.shownId : undefined;
