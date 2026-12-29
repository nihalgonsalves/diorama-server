import { httpUrlSchema } from "@diorama-server/core/urls";
import { z } from "zod";

/** The exporters read the other `OTEL_EXPORTER_OTLP_*` variables themselves, such as the headers. */
export const telemetryEnvSchema = z.object({
  OTEL_EXPORTER_OTLP_ENDPOINT: httpUrlSchema()
    .optional()
    .describe("Collector base URL. Enables trace and log export."),
  OTEL_EXPORTER_OTLP_PROTOCOL: z
    .literal("http/protobuf")
    .default("http/protobuf")
    .describe("Only HTTP with Protobuf is supported."),
  OTEL_LOGS_EXPORTER: z
    .enum(["otlp", "none"])
    .default("otlp")
    .describe("Set to `none` for traces only."),
  COMMIT_SHA: z
    .string()
    .optional()
    .describe("Version reported in telemetry and shown to signed-in people."),
});

export const telemetrySettingsFrom = (env: z.output<typeof telemetryEnvSchema>) => ({
  exports: env.OTEL_EXPORTER_OTLP_ENDPOINT !== undefined,
  exportsLogs: env.OTEL_LOGS_EXPORTER === "otlp",
  serviceVersion: env.COMMIT_SHA === "" ? undefined : env.COMMIT_SHA,
});

export type TelemetrySettings = ReturnType<typeof telemetrySettingsFrom>;
