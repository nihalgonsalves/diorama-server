import { setTimeout } from "node:timers/promises";

import { getLogger, type Sink } from "@logtape/logtape";
import { context, diag, type DiagLogger, DiagLogLevel, SpanKind, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { PgInstrumentation } from "@opentelemetry/instrumentation-pg";
import { UndiciInstrumentation } from "@opentelemetry/instrumentation-undici";
import {
  defaultResource,
  detectResources,
  resourceAttributesEnvDetector,
  resourceFromAttributes,
  serviceNameEnvDetector,
} from "@opentelemetry/resources";
import {
  BatchLogRecordProcessor,
  LoggerProvider,
  type LogRecordExporter,
} from "@opentelemetry/sdk-logs";
import {
  BatchSpanProcessor,
  type Sampler,
  SamplingDecision,
  type SpanExporter,
  TracerProvider,
} from "@opentelemetry/sdk-trace";
import { Client } from "pg";

import { createLogExportSink, spanExceptionSink, telemetryCategory } from "./log-sink.ts";
import { createPrivateSpanExporter } from "./private-span-exporter.ts";
import { ownScope } from "./spans.ts";

const logger = getLogger(telemetryCategory);

/** This timeout and the grace period for open requests must total less than Docker's 10 seconds. */
const flushTimeout = Temporal.Duration.from({ seconds: 3 });

/** A stream can continue for hours after its request's span ends. Its queries would join that trace. */
const withoutQueriesOfStreams: Sampler = {
  shouldSample: (parentContext, _traceId, _name, kind) => {
    const isAfterParent = trace.getSpan(parentContext)?.isRecording() === false;
    return {
      decision:
        kind === SpanKind.CLIENT && isAfterParent
          ? SamplingDecision.NOT_RECORD
          : SamplingDecision.RECORD_AND_SAMPLED,
    };
  },
  toString: () => "withoutQueriesOfStreams",
};

/** The instrumentation patches a module when it loads, but a bundle never loads `pg` separately. */
const patchPg = (instrumentation: PgInstrumentation) => {
  instrumentation
    .getModuleDefinitions()
    .find(({ name }) => name === "pg")
    ?.patch?.({ Client });
};

const logProblem =
  (level: "debug" | "warn" | "error") =>
  (...problem: unknown[]) => {
    logger[level]("Telemetry had a problem", { problem: problem.map(String).join(" ") });
  };

const problemLogger: DiagLogger = {
  error: logProblem("error"),
  warn: logProblem("warn"),
  info: logProblem("debug"),
  debug: logProblem("debug"),
  verbose: logProblem("debug"),
};

export type Telemetry = AsyncDisposable & { logSinks: Sink[] };

export const startExporting = ({
  serviceName,
  serviceVersion,
  spanExporter,
  logExporter,
}: {
  serviceName: string;
  serviceVersion?: string | undefined;
  spanExporter: SpanExporter;
  logExporter?: LogRecordExporter | undefined;
}): Telemetry => {
  diag.setLogger(problemLogger, {
    logLevel: DiagLogLevel.WARN,
    suppressOverrideMessage: true,
  });
  const resource = defaultResource()
    .merge(
      resourceFromAttributes({
        "service.name": serviceName,
        "service.instance.id": crypto.randomUUID(),
        "service.version": serviceVersion,
      }),
    )
    .merge(detectResources({ detectors: [resourceAttributesEnvDetector, serviceNameEnvDetector] }));
  const tracerProvider = new TracerProvider({
    resource,
    sampler: withoutQueriesOfStreams,
    spanProcessors: [new BatchSpanProcessor({ exporter: createPrivateSpanExporter(spanExporter) })],
  });
  const loggerProvider = new LoggerProvider({
    resource,
    processors: logExporter ? [new BatchLogRecordProcessor({ exporter: logExporter })] : [],
  });

  // `waku dev` starts the server again in the same process.
  context.disable();
  trace.disable();
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  trace.setGlobalTracerProvider(tracerProvider);
  // Without a propagator, clients can't choose trace ids and other servers don't get ours.
  const undici = new UndiciInstrumentation({ requireParentforSpans: true });
  patchPg(new PgInstrumentation({ requireParentSpan: true, ignoreConnectSpans: true }));

  return {
    logSinks: [
      spanExceptionSink,
      ...(logExporter ? [createLogExportSink(loggerProvider.getLogger(ownScope))] : []),
    ],
    [Symbol.asyncDispose]: async () => {
      undici.disable();
      await Promise.race([
        Promise.allSettled([tracerProvider.shutdown(), loggerProvider.shutdown()]),
        setTimeout(flushTimeout.total("milliseconds"), undefined, { ref: false }),
      ]);
    },
  };
};
