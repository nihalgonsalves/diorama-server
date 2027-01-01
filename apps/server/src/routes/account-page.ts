import type { OAuthStore } from "@diorama-server/core/auth/oauth-store";
import type { Principal } from "@diorama-server/core/auth/principal";
import type { SessionStore } from "@diorama-server/core/auth/session-store";

import type { ClientNames } from "../oauth/client-names.ts";
import type { ConnectedApp } from "../shared/connected-apps.ts";
import type { SignedInBrowser } from "../shared/signed-in-browsers.ts";

export const createConnectedAppsData =
  ({ store, clientNames }: { store: OAuthStore; clientNames: ClientNames }) =>
  async ({ id }: Principal): Promise<ConnectedApp[]> =>
    Promise.all(
      (await store.connectedClients(id)).map(async (client) => ({
        client_id: client.clientId,
        name: await clientNames(client.clientId),
        connections: client.grants,
        shares_from_chat: client.sharesFromChat,
        sends_feedback: client.sendsFeedback,
        first_connected_at: client.firstConnectedAt.toString(),
        last_refreshed_at: client.lastRefreshedAt.toString(),
      })),
    );

export type ConnectedAppsData = ReturnType<typeof createConnectedAppsData>;

export const createSignedInBrowsersData =
  ({ sessions }: { sessions: SessionStore }) =>
  async ({ id }: Principal, sessionIdHash: string): Promise<SignedInBrowser[]> =>
    (await sessions.listSessions(id, sessionIdHash)).map((session) => ({
      id: session.publicId,
      label: session.browser,
      is_current: session.isCurrent,
      signed_in_at: session.signedInAt.toString(),
    }));

export type SignedInBrowsersData = ReturnType<typeof createSignedInBrowsersData>;
