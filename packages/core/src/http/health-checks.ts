import { getLogger } from "@logtape/logtape";

const logger = getLogger(["diorama", "core"]);

export type HealthChecks = Record<string, () => Response | Promise<Response>>;

const headers = { "cache-control": "no-store" };

const isAlive = (): Response => new Response("ok", { headers });

export const createHealthChecks = (pingDatabase: () => Promise<void>): HealthChecks => {
  let pendingPing: Promise<"up" | "down"> | undefined;

  /** Concurrent requests share one query, because anyone can send them. */
  const databaseState = async () => {
    pendingPing ??= pingDatabase()
      .then(
        () => "up" as const,
        (error: unknown) => {
          logger.warn("The database didn't answer a health check", { error });
          return "down" as const;
        },
      )
      .finally(() => {
        pendingPing = undefined;
      });
    return pendingPing;
  };

  const isReady = async (): Promise<Response> =>
    (await databaseState()) === "up"
      ? isAlive()
      : new Response("database unavailable", { status: 503, headers });

  return { "/healthz": isAlive, "/livez": isAlive, "/readyz": isReady };
};
