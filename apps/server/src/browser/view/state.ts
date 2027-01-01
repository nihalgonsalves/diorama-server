import { displayName } from "@diorama-server/core/auth/display-names";
import type { Role } from "@diorama-server/core/auth/roles";
import { hostCapabilityNames } from "@diorama-server/core/feedback/feedback-store";
import type { TypeId } from "@diorama-server/core/type-ids";
import { type PageHostContext, pageStylesSchema } from "@diorama-server/protocol/runtime";
import type { App, McpUiDisplayMode, McpUiHostContext } from "@modelcontextprotocol/ext-apps";
import { atom, createStore } from "jotai";
import type { z } from "zod";

import type { ClientInfo } from "../../shared/client-info.ts";
import type { dioramaSummarySchema, listDioramasOutputSchema } from "../../shared/diorama-tools.ts";
import type { ListLayout } from "../../shared/list-layout.ts";
import type { ListSearch } from "../../shared/list-search.ts";
import type { Authorship } from "../../shared/untrusted.ts";
import { createQueryClient } from "../query-client.ts";
import type { connectRuntimeHost } from "../runtime-host.ts";

type ShownBy = "tool" | "person" | "edit" | "moved" | "picked" | "published";

export const followsVersions = (shownBy: ShownBy) =>
  shownBy !== "picked" && shownBy !== "published";

export type ShownDiorama = {
  id: TypeId<"dio">;
  role: Role;
  owner: string;
  inSpace: boolean;
  url: string;
  moveUrl: string | undefined;
  versionId: TypeId<"ver">;
  versionNumber: number;
  firstVersionHasThumbnail: boolean;
  title: string;
  description: string | undefined;
  pinned: boolean;
  archived: boolean;
  authorship: Authorship;
  shownBy: ShownBy;
  path?: string | undefined;
  hash?: string | undefined;
  attempt?: number;
};

export type DioramaSummary = z.infer<typeof dioramaSummarySchema>;
export type DioramaList = z.infer<typeof listDioramasOutputSchema>;

export const shownDiorama = (
  {
    id,
    role,
    owner,
    space_id: spaceId,
    url,
    move_url: moveUrl,
    title,
    description,
    pinned,
    archived,
    has_thumbnail: firstVersionHasThumbnail,
    current_version: version,
  }: DioramaSummary,
  shownBy: ShownBy,
): ShownDiorama => ({
  pinned: pinned ?? false,
  archived: archived ?? false,
  id,
  role,
  owner,
  inSpace: spaceId !== undefined,
  url,
  moveUrl,
  versionId: version.id,
  versionNumber: version.number,
  firstVersionHasThumbnail,
  authorship: version,
  title,
  description,
  shownBy,
});

export type ViewSearch = ListSearch & { space?: DioramaList["space"] };

export type Screen =
  | { kind: "loading" }
  | { kind: "status"; message: string }
  | { kind: "list"; tellModel: boolean }
  | { kind: "spaces" }
  | { kind: "diorama"; diorama: ShownDiorama }
  | { kind: "card"; diorama: DioramaSummary }
  | { kind: "debug"; clientInfo: ClientInfo }
  | { kind: "closed" };

export const viewElementId = "view";

export const viewStore = createStore();
export const viewQueryClient = createQueryClient();

export const screenAtom = atom<Screen>({ kind: "loading" });

export const listSearchAtom = atom<ViewSearch>();

export const pickedListLayoutAtom = atom<ListLayout>();

export const listStartAtom = atom<{ search: ViewSearch; start: number }>();

export const hostCapabilitiesAtom = atom<ReturnType<App["getHostCapabilities"]>>();
export const hostVersionAtom = atom<ReturnType<App["getHostVersion"]>>();

export const hostDetailsAtom = atom((get) => {
  const host = get(hostVersionAtom);
  // Claude lists the capabilities it lacks too, as `undefined`.
  const capabilities = get(hostCapabilitiesAtom);
  return {
    host_name: displayName(host?.name ?? null),
    host_version: displayName(host?.version ?? null),
    host_capabilities: hostCapabilityNames.filter((name) => capabilities?.[name] !== undefined),
  };
});
export const hostContextAtom = atom<McpUiHostContext>();

/** Hosts may answer a request without announcing the new mode in their context. */
export const displayModeAtom = atom<McpUiDisplayMode>("inline");

export const availableDisplayModesAtom = atom(
  (get) => get(hostContextAtom)?.availableDisplayModes ?? [],
);
export const themeAtom = atom((get) => get(hostContextAtom)?.theme);

/** Styles a page can't take are all left out, rather than failing the rest of its context. */
const parsePageStyles = (styles: McpUiHostContext["styles"], variables: Record<string, string>) => {
  if (!styles) return undefined;
  const parsed = pageStylesSchema.safeParse({ variables, css: styles.css });
  return parsed.success ? parsed.data : undefined;
};

export const hostVariablesAtom = atom<Record<string, string>>({});

/** Sets both at once, so pages never get new variables with the old theme. */
export const receivedHostContextAtom = atom(
  null,
  (_get, set, context: McpUiHostContext | undefined, variables: Record<string, string>) => {
    set(hostContextAtom, context);
    set(hostVariablesAtom, variables);
  },
);

const hostStylesAtom = atom((get) => get(hostContextAtom)?.styles);
const pageStylesAtom = atom((get) => parsePageStyles(get(hostStylesAtom), get(hostVariablesAtom)));

export const pageHostContextAtom = atom((get): PageHostContext => {
  const theme = get(themeAtom);
  const styles = get(pageStylesAtom);
  return { ...(theme ? { theme } : {}), ...(styles ? { styles } : {}) };
});

export const pageRuntimeAtom = atom<ReturnType<typeof connectRuntimeHost>>();
