import { inQuotes } from "@diorama-server/core/auth/display-names";

export type ClientName =
  | { type: "verified-host"; name: string }
  | { type: "self-chosen"; name: string }
  | { type: "unnamed" };

export const clientLabel = (client: ClientName) => {
  switch (client.type) {
    case "verified-host":
      return client.name;
    case "self-chosen":
      return inQuotes(client.name);
    case "unnamed":
      return "Unnamed app";
    default:
      return client satisfies never;
  }
};

export type ConnectedApp = {
  clientId: string;
  name: ClientName;
  connections: number;
  firstConnectedAt: string;
  lastRefreshedAt: string;
};

export const connectedAppNames = (apps: Pick<ConnectedApp, "name">[]) => [
  ...new Set(apps.map(({ name }) => clientLabel(name))),
];
