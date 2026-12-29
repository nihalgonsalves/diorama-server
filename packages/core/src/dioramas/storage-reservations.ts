import { setTimeout as sleep } from "node:timers/promises";

import { fileDeletionTimeout } from "../content/file-store.ts";

import type { DioramaStore } from "./diorama-store.ts";

export const deletionLeaseDuration = fileDeletionTimeout.add({ seconds: 60 });
const longestWait = deletionLeaseDuration.add({ seconds: 5 });
const retryAfterMs = 250;

export const reserveStorage = async (
  dioramas: Pick<DioramaStore, "tryReserveStorage">,
  ...reservation: Parameters<DioramaStore["tryReserveStorage"]>
) => {
  const givesUpAt = performance.now() + longestWait.total("milliseconds");
  const reserve = async (): Promise<{ outcome: "reserved" | "storage-full" }> => {
    const { outcome } = await dioramas.tryReserveStorage(...reservation);
    if (outcome !== "being-deleted") return { outcome };
    if (performance.now() >= givesUpAt) throw new Error("A file is still being deleted");
    await sleep(retryAfterMs);
    return reserve();
  };
  return reserve();
};
