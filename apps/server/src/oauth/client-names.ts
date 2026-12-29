import { authorLabel } from "@diorama-server/core/auth/display-names";
import type { ServerSecrets } from "@diorama-server/core/crypto/keys";

import type { ClientName } from "../shared/connected-apps.ts";

import { isClientMetadataUrl } from "./client-metadata.ts";
import { createClientIdCodec } from "./registered-clients.ts";

export const createClientNames = (secrets: ServerSecrets) => {
  const clientIds = createClientIdCodec(secrets);
  return async (clientId: string): Promise<ClientName> => {
    if (isClientMetadataUrl(clientId)) {
      const host = URL.parse(clientId)?.host;
      return host === undefined ? { type: "unnamed" } : { type: "verified-host", name: host };
    }
    const name = authorLabel((await clientIds.read(clientId))?.clientName ?? "");
    return name === "" ? { type: "unnamed" } : { type: "self-chosen", name };
  };
};

export type ClientNames = ReturnType<typeof createClientNames>;
