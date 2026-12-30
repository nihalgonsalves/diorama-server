import { inQuotes } from "@diorama-server/core/auth/display-names";
import { z } from "zod";

export const clientNameSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("verified-host"), name: z.string() }),
  z.object({ type: z.literal("self-chosen"), name: z.string() }),
  z.object({ type: z.literal("unnamed") }),
]);

export type ClientName = z.infer<typeof clientNameSchema>;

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
  sharesFromChat: boolean;
  firstConnectedAt: string;
  lastRefreshedAt: string;
};

export const connectedAppNames = (apps: Pick<ConnectedApp, "name">[]) => [
  ...new Set(apps.map(({ name }) => clientLabel(name))),
];
