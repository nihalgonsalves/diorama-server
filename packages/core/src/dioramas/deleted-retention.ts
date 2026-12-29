import { eachInTurn } from "../each-in-turn.ts";

import type { DioramaStore } from "./diorama-store.ts";

const maxPurgesPerRun = 50;

export const purgeAfterRetention = async (
  dioramas: Pick<DioramaStore, "listLongDeleted" | "purgeLongDeleted">,
  retention: Temporal.Duration,
) =>
  eachInTurn(await dioramas.listLongDeleted(retention, maxPurgesPerRun), async (location) =>
    dioramas.purgeLongDeleted(location, retention),
  );
