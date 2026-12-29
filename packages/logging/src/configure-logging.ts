import { AsyncLocalStorage } from "node:async_hooks";
import { inspect } from "node:util";

import { withoutQueryValues } from "@diorama-server/storage-postgres/loggable-error";
import {
  configureSync,
  getAnsiColorFormatter,
  getConsoleSink,
  type LogLevel,
  type LogRecord,
  jsonLinesFormatter,
  type Sink,
} from "@logtape/logtape";

const recordWithoutQueryValues = (record: LogRecord): LogRecord => ({
  ...record,
  message: record.message.map(withoutQueryValues),
  properties: Object.fromEntries(
    Object.entries(record.properties).map(([name, value]) => [name, withoutQueryValues(value)]),
  ),
});

export const configureLogging = ({
  lowestLevel,
  sinks,
}: {
  lowestLevel: LogLevel;
  sinks: Sink[];
}) => {
  configureSync({
    reset: true,
    contextLocalStorage: new AsyncLocalStorage(),
    sinks: {
      clean: (record) => {
        const cleaned = recordWithoutQueryValues(record);
        for (const sink of sinks) sink(cleaned);
      },
    },
    loggers: [
      { category: "diorama", lowestLevel, sinks: ["clean"] },
      { category: ["logtape", "meta"], lowestLevel: "warning", sinks: ["clean"] },
    ],
  });
};

export const readableConsole = getConsoleSink({
  formatter: getAnsiColorFormatter({
    timestamp: "time",
    format: ({ timestamp, level, message, record: { properties } }) =>
      `${timestamp} ${level} ${message} ${inspect(properties, { breakLength: Infinity, colors: true, depth: null })}`,
  }),
});

export const configureServerLogging = (
  nodeEnv: "development" | "production" | "test",
  otherSinks: Sink[],
) => {
  const isDevelopment = nodeEnv === "development";
  const consoleSink = isDevelopment
    ? readableConsole
    : getConsoleSink({ formatter: jsonLinesFormatter });
  configureLogging({
    lowestLevel: isDevelopment ? "debug" : "info",
    sinks: [consoleSink, ...otherSinks],
  });
};
