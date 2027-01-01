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
    case "self-chosen":
      return client.name;
    case "unnamed":
      return "Unnamed app";
    default:
      return client satisfies never;
  }
};

export const connectedAppSchema = z.object({
  client_id: z.string(),
  name: clientNameSchema,
  connections: z.int(),
  shares_from_chat: z.boolean(),
  sends_feedback: z.boolean(),
  first_connected_at: z.string(),
  last_refreshed_at: z.string(),
});

export const changeAppPermissionsInputSchema = connectedAppSchema
  .pick({ shares_from_chat: true, sends_feedback: true })
  .partial()
  .extend({ client_id: z.string().min(1) })
  .refine(
    (input) => input.shares_from_chat !== undefined || input.sends_feedback !== undefined,
    "Give at least one permission",
  );

export type ConnectedApp = z.infer<typeof connectedAppSchema>;

export const connectedAppNames = (apps: Pick<ConnectedApp, "name">[]) => [
  ...new Set(apps.map(({ name }) => clientLabel(name))),
];
