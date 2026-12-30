import { viewerPath } from "@diorama-server/core/orgs/org-paths";
import { ORPCError } from "@orpc/client";
import { useQuery } from "@tanstack/react-query";
import { type Atom, useAtomValue } from "jotai";
import { createContext, use } from "react";

import type { ShellConfig } from "../../shared/shell.ts";
import { isUnauthorized, orpc } from "../api-client.ts";
import { linkedVersionId } from "../versions.ts";

import type { Viewer } from "./create-viewer.ts";

const versionsRetryDelay = Temporal.Duration.from({ seconds: 5 });

export const ViewerContext = createContext<{ viewer: Viewer; config: ShellConfig } | undefined>(
  undefined,
);

export const useViewer = () => {
  const context = use(ViewerContext);
  if (!context) throw new Error("Viewer components need a ViewerContext");
  return context;
};

export const useViewerValue = <Value>(from: Atom<Value>) =>
  useAtomValue(from, { store: useViewer().viewer.store });

export const useWatchedDiorama = () => {
  const { config } = useViewer();
  const watched = useQuery({
    ...orpc.dioramas.watchVersions.experimental_liveOptions({
      input: { diorama_id: config.dioramaId },
    }),
    retry: (_, error) =>
      !(isUnauthorized(error) || (error instanceof ORPCError && error.code === "NOT_FOUND")),
    retryDelay: versionsRetryDelay.total("milliseconds"),
    refetchOnWindowFocus: ({ state }) => !isUnauthorized(state.error),
    refetchOnReconnect: ({ state }) => !isUnauthorized(state.error),
    // A stream that ends without an error counts as a finished query, which nothing would retry.
    refetchInterval: ({ state }) =>
      state.status === "error" ? false : versionsRetryDelay.total("milliseconds"),
  });
  const versions = watched.data?.versions ?? config.versions;
  const shownVersion = { versions, shownId: config.shownVersionId };
  return {
    role: watched.data?.role ?? config.role,
    shownVersion,
    linkedPath: viewerPath(config.orgSlug, config.dioramaId, linkedVersionId(shownVersion)),
    lostAccess: watched.error instanceof ORPCError && watched.error.code === "NOT_FOUND",
    sessionEnded: isUnauthorized(watched.error),
  };
};
