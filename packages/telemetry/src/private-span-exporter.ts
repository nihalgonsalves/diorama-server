import type { ReadableSpan, SpanExporter } from "@opentelemetry/sdk-trace";

import { ownScope } from "./spans.ts";

const exportedAttributes = new Set([
  "db.namespace",
  "db.operation.name",
  "db.query.text",
  "db.system.name",
  "error.type",
  "http.request.method",
  "http.response.status_code",
  "server.address",
  "server.port",
]);

/** Library spans contain user data: file names and tokens in URLs, and values in Postgres's errors. */
const withoutUserData = (span: ReadableSpan): ReadableSpan => {
  if (span.instrumentationScope.name === ownScope) return span;
  const attributes = Object.fromEntries(
    Object.entries(span.attributes).filter(([name]) => exportedAttributes.has(name)),
  );
  return {
    name: span.name,
    kind: span.kind,
    spanContext: () => span.spanContext(),
    ...(span.parentSpanContext && { parentSpanContext: span.parentSpanContext }),
    startTime: span.startTime,
    endTime: span.endTime,
    status: { code: span.status.code },
    attributes,
    links: [],
    events: [],
    duration: span.duration,
    ended: span.ended,
    resource: span.resource,
    instrumentationScope: span.instrumentationScope,
    droppedAttributesCount: 0,
    droppedEventsCount: 0,
    droppedLinksCount: 0,
  };
};

export const createPrivateSpanExporter = (exporter: SpanExporter): SpanExporter => ({
  export: (spans, onResult) => {
    exporter.export(spans.map(withoutUserData), onResult);
  },
  shutdown: async () => exporter.shutdown(),
  forceFlush: async () => exporter.forceFlush?.(),
});
