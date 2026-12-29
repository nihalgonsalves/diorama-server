import { httpUrlSchema } from "@diorama-server/core/urls";
import { z } from "zod";

/** The exporters read the other `OTEL_EXPORTER_OTLP_*` variables themselves, such as the headers. */
export const telemetryEnvSchema = z.object({
  OTEL_EXPORTER_OTLP_ENDPOINT: httpUrlSchema().optional(),
  OTEL_EXPORTER_OTLP_PROTOCOL: z.literal("http/protobuf").default("http/protobuf"),
  OTEL_LOGS_EXPORTER: z.enum(["otlp", "none"]).default("otlp"),
  COMMIT_SHA: z.string().optional(),
});

export const telemetrySettingsFrom = (env: z.output<typeof telemetryEnvSchema>) => ({
  exports: env.OTEL_EXPORTER_OTLP_ENDPOINT !== undefined,
  exportsLogs: env.OTEL_LOGS_EXPORTER === "otlp",
  serviceVersion: env.COMMIT_SHA === "" ? undefined : env.COMMIT_SHA,
});

export type TelemetrySettings = ReturnType<typeof telemetrySettingsFrom>;
