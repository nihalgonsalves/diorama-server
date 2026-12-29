import { inspect } from "node:util";

import type { LogLevel, LogRecord, Sink } from "@logtape/logtape";
import { type Attributes, type Logger, SeverityNumber } from "@opentelemetry/api";

import { exceptionAttributes, recordException } from "./spans.ts";

export const telemetryCategory = ["diorama", "telemetry"];

const severities = {
  trace: SeverityNumber.TRACE,
  debug: SeverityNumber.DEBUG,
  info: SeverityNumber.INFO,
  warning: SeverityNumber.WARN,
  error: SeverityNumber.ERROR,
  fatal: SeverityNumber.FATAL,
} satisfies Record<LogLevel, SeverityNumber>;

const attributesFrom = ({ category, properties }: LogRecord): Attributes => {
  const { error, ...others } = properties;
  return {
    "log.category": category.join("."),
    ...Object.fromEntries(
      Object.entries(others).map(([name, value]) => [
        name,
        typeof value === "number" || typeof value === "boolean" || typeof value === "string"
          ? value
          : inspect(value),
      ]),
    ),
    ...(error !== undefined && exceptionAttributes(error)),
  };
};

const isFromTelemetry = ({ category }: LogRecord) =>
  telemetryCategory.every((name, index) => category[index] === name);

export const spanExceptionSink: Sink = ({ level, properties: { error } }) => {
  if (level === "error" && error !== undefined) recordException(error);
};

export const createLogExportSink =
  (logger: Logger): Sink =>
  (record) => {
    // A failed export logs an error. That error must not cause another export.
    if (isFromTelemetry(record)) return;
    logger.emit({
      timestamp: record.timestamp,
      severityNumber: severities[record.level],
      severityText: record.level,
      body: record.message.map(String).join(""),
      attributes: attributesFrom(record),
    });
  };
