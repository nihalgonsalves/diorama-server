import { configureServerLogging } from "@diorama-server/logging/configure-logging";

export { ChangeRelay } from "./change-relay.ts";
export { Diorama } from "./diorama-object.ts";

configureServerLogging("production", []);

export default {
  fetch: () => new Response(null, { status: 404 }),
} satisfies ExportedHandler;
