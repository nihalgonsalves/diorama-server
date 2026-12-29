import type { TelemetrySettings } from "./settings.ts";
import type { Telemetry } from "./start-exporting.ts";

/** The SDK is large. It loads only when the server exports telemetry. */
export const startTelemetry = async (
  serviceName: string,
  { exports, exportsLogs, serviceVersion }: TelemetrySettings,
): Promise<Telemetry> => {
  if (!exports) return { logSinks: [], [Symbol.asyncDispose]: async () => undefined };
  const [{ startExporting }, { OTLPTraceExporter }, { OTLPLogExporter }] = await Promise.all([
    import("./start-exporting.ts"),
    import("@opentelemetry/exporter-trace-otlp-proto"),
    import("@opentelemetry/exporter-logs-otlp-proto"),
  ]);
  return startExporting({
    serviceName,
    serviceVersion,
    spanExporter: new OTLPTraceExporter(),
    logExporter: exportsLogs ? new OTLPLogExporter() : undefined,
  });
};
