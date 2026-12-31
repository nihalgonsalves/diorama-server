import { dataLimits, isSegment, splitDataPath } from "@diorama-server/protocol/data";
import { z } from "zod";

import type { DioramaAccess, AuthorizedDiorama } from "../auth/authorization.ts";
import { hasRole, type PageRole, pageRoleOf, pageRoleSchema } from "../auth/roles.ts";
import { type TypeId, typeId } from "../type-ids.ts";

const selfSegment = "{self}";

/** Under `data`, only `data/users/{id}` exists. It belongs to that user alone, and even the owner cannot access it. */
const privateRoot = "data";

const dataRuleSchema = z
  .strictObject({
    path: z
      .string()
      .refine((path) => {
        const segments = splitDataPath(path);
        return (
          segments.length <= dataLimits.maxPathSegments &&
          segments.every((segment) => segment === selfSegment || isSegment(segment))
        );
      }, `Rule paths are data paths whose segments may also be ${selfSegment}`)
      .refine(
        (path) => splitDataPath(path)[0] !== privateRoot,
        `Rules can't cover ${privateRoot}/`,
      ),
    read: pageRoleSchema.optional(),
    write: pageRoleSchema.optional(),
  })
  .refine((rule) => rule.read ?? rule.write, "A rule sets read, write or both")
  .refine(
    (rule) => rule.read === undefined || splitDataPath(rule.path).length % 2 === 1,
    "Only collections set read, so a query's results are readable as a whole",
  );

export const dataRulesSchema = z
  .array(dataRuleSchema)
  .max(100)
  .refine(
    (rules) => new Set(rules.map(({ path }) => path)).size === rules.length,
    "Each path has one rule",
  );

export type DataRules = z.infer<typeof dataRulesSchema>;

export type Operation = "read" | "write";

export type DataReader = { userId: TypeId<"usr">; role: PageRole };

export type DataAccess = DioramaAccess<"read", AuthorizedDiorama & { dataRules: DataRules }>;

export const dataReaderOf = ({ principal, role }: DataAccess): DataReader => ({
  userId: typeId("usr", principal.id),
  role: pageRoleOf(role),
});

/** Returns `undefined` if the pattern does not cover the path. Returns `false` if it covers the path only through the `{self}` of someone else. */
const coversOwn = (pattern: string[], segments: string[], userId: TypeId<"usr">) => {
  if (pattern.length > segments.length) return undefined;
  let own = true;
  for (const [index, segment] of pattern.entries()) {
    if (segment === selfSegment) own &&= segments[index] === userId;
    else if (segment !== segments[index]) return undefined;
  }
  return own;
};

/**
 * The longest matching rule that sets access decides. Without such a rule, only owners have
 * access. A `{self}` segment matches every id, but grants access only to that user. For the id of
 * someone else, only owners have access.
 */
export const allowsData = (
  rules: DataRules,
  { userId, role }: DataReader,
  operation: Operation,
  path: string,
) => {
  const segments = splitDataPath(path);
  const [root, users, owner] = segments;
  if (root === privateRoot) return users === "users" && owner === userId;
  let decided: { length: number; minimum: PageRole } = { length: 0, minimum: "owner" };
  for (const rule of rules) {
    const minimum = rule[operation];
    if (!minimum) continue;
    const pattern = splitDataPath(rule.path);
    if (pattern.length <= decided.length) continue;
    const own = coversOwn(pattern, segments, userId);
    if (own !== undefined) decided = { length: pattern.length, minimum: own ? minimum : "owner" };
  }
  return hasRole(role, decided.minimum);
};

export const accessAllowsData = (access: DataAccess, operation: Operation, path: string) =>
  allowsData(access.diorama.dataRules, dataReaderOf(access), operation, path);
