import { withoutLiterals } from "@diorama-server/core/sql-text";
import { getLogger } from "@logtape/logtape";
import {
  type Attributes,
  type Span,
  SpanKind,
  type SpanOptions,
  SpanStatusCode,
  trace,
} from "@opentelemetry/api";

const logger = getLogger(["diorama", "jobs"]);

export const ownScope = "@diorama-server/telemetry";

const stackWithCauses = (error: unknown): string => {
  if (!(error instanceof Error)) return String(error);
  const inner: unknown[] = error instanceof AggregateError ? error.errors : [];
  const causes = error.cause === undefined ? inner : [...inner, error.cause];
  return [error.stack ?? String(error), ...causes.map(stackWithCauses)].join("\nCaused by: ");
};

export const exceptionAttributes = (error: unknown): Attributes => ({
  "exception.type": error instanceof Error ? error.name : typeof error,
  "exception.message": error instanceof Error ? error.message : String(error),
  "exception.stacktrace": stackWithCauses(error),
});

export const recordException = (error: unknown) => {
  const span = trace.getActiveSpan();
  if (span?.isRecording() === true) span.addEvent("exception", exceptionAttributes(error));
};

export const markSpanFailed = () => {
  trace.getActiveSpan()?.setStatus({ code: SpanStatusCode.ERROR });
};

export const annotateSpan = (attributes: Attributes) => {
  trace.getActiveSpan()?.setAttributes(attributes);
};

export const inSpan = async <Result>(
  name: string,
  options: SpanOptions,
  work: (span: Span) => Promise<Result>,
): Promise<Result> =>
  trace.getTracer(ownScope).startActiveSpan(name, options, async (span) => {
    try {
      return await work(span);
    } catch (error) {
      span.setStatus({ code: SpanStatusCode.ERROR });
      throw error;
    } finally {
      span.end();
    }
  });

type DatabaseQuery = { system: string; statements: readonly { sql: string }[] };

/** For databases without an instrumentation library. */
export const inQuerySpan = async <Result>(
  { system, statements }: DatabaseQuery,
  work: () => Promise<Result>,
): Promise<Result> => {
  if (trace.getActiveSpan()?.isRecording() !== true) return work();
  const text = statements.map(({ sql }) => withoutLiterals(sql)).join("; ");
  const operation = statements.length === 1 ? /\w+/.exec(text)?.[0].toUpperCase() : "BATCH";
  return inSpan(
    `${system}.query:${operation}`,
    {
      kind: SpanKind.CLIENT,
      attributes: {
        "db.system.name": system,
        "db.operation.name": operation,
        "db.query.text": text,
        ...(statements.length > 1 && { "db.operation.batch.size": statements.length }),
      },
    },
    work,
  );
};

export const runJobAndLogFailure = async (name: string, work: () => Promise<unknown>) =>
  inSpan(name, { root: true }, async () => {
    try {
      await work();
    } catch (error) {
      logger.error("A job failed", { job: name, error });
      markSpanFailed();
    }
  });

export const inToolSpan = async <Result extends object>(
  name: string,
  attributes: Attributes,
  work: () => Promise<Result>,
) =>
  inSpan(
    `tools/call ${name}`,
    { kind: SpanKind.SERVER, attributes: { ...attributes, "gen_ai.tool.name": name } },
    async (span) => {
      const result = await work();
      if ("isError" in result && result.isError === true)
        span.setAttribute("error.type", "tool_error");
      return result;
    },
  );
