import { configureLogging, readableConsole } from "@diorama-server/logging/configure-logging";

configureLogging({ lowestLevel: "error", sinks: [readableConsole] });
