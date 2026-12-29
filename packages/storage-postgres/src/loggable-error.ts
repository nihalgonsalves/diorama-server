import { withoutLiterals } from "@diorama-server/core/sql-text";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { DatabaseError } from "pg-protocol";

const framesOf = ({ message, stack = "" }: Error) => {
  const messageStart = stack.indexOf(message);
  return messageStart === -1 ? "" : stack.slice(messageStart + message.length);
};

const withMessage = (error: Error, message: string, options?: ErrorOptions) => {
  const replaced = new Error(message, options);
  replaced.name = error.name;
  replaced.stack = `${error.name}: ${message}${framesOf(error)}`;
  return replaced;
};

const describePostgresError = ({ code, table, column, constraint }: DatabaseError) =>
  Object.entries({ code, table, column, constraint })
    .filter(([, value]) => value !== undefined)
    .map(([field, value]) => `${field} ${value}`)
    .join(", ");

/**
 * Failed queries hold user data: Drizzle's message has the parameters and literals, and Postgres's message and
 * detail quote values.
 */
export const withoutQueryValues = (error: unknown): unknown => {
  if (Array.isArray(error)) return error.map(withoutQueryValues);
  if (error instanceof DatabaseError) return withMessage(error, describePostgresError(error));
  if (error instanceof DrizzleQueryError) {
    return withMessage(error, `Failed query: ${withoutLiterals(error.query)}`, {
      cause: withoutQueryValues(error.cause),
    });
  }
  if (error instanceof AggregateError) {
    return Object.assign(
      withMessage(error, error.message, { cause: withoutQueryValues(error.cause) }),
      { errors: withoutQueryValues(error.errors) },
    );
  }
  if (error instanceof Error && error.cause !== undefined) {
    const cause = withoutQueryValues(error.cause);
    return cause === error.cause ? error : withMessage(error, error.message, { cause });
  }
  return error;
};
