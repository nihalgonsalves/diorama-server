import type { DioramaLocation } from "../content/file-store.ts";

export type AccountDeletionStore = {
  request: (
    userId: string,
  ) => Promise<
    { outcome: "requested"; verifiedEmail: string | null } | { outcome: "already-requested" }
  >;
  takeRequested: (requestedFor: Temporal.Duration, limit: number) => Promise<string[]>;
  listOwnDioramas: (userId: string, limit: number) => Promise<DioramaLocation[]>;
  purgeOwnDiorama: (userId: string, location: DioramaLocation) => Promise<void>;
  listDioramasWithDataBy: (userId: string, limit: number) => Promise<string[]>;
  forgetDataContributor: (userId: string, dioramaId: string) => Promise<void>;
  deleteUser: (userId: string) => Promise<void>;
  deleteEmptiedOrgs: () => Promise<void>;
};
