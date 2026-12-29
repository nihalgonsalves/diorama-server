import { getLogger } from "@logtape/logtape";

const logger = getLogger(["diorama", "core"]);

/** Shorter than the 10 seconds that Docker waits before it kills a container. */
const openRequestsGrace = Temporal.Duration.from({ seconds: 5 });

type ClosableServer = AsyncDisposable & { closeAllConnections?: () => void };

const closeServer = async (server: ClosableServer) => {
  const graceEnds = setTimeout(() => {
    server.closeAllConnections?.();
  }, openRequestsGrace.total("milliseconds"));
  await server[Symbol.asyncDispose]();
  clearTimeout(graceEnds);
};

export const closeOnSignal = (server: ClosableServer, closeResources: () => Promise<void>) => {
  const close = () => {
    process.off("SIGTERM", close);
    process.off("SIGINT", close);
    closeServer(server)
      .then(closeResources)
      .catch((error: unknown) => {
        logger.error("Shutting down failed", { error });
        process.exitCode = 1;
      })
      .finally(() => {
        // Telemetry exports that still retry would keep the process running.
        process.exit();
      });
  };
  process.on("SIGTERM", close);
  process.on("SIGINT", close);
};
