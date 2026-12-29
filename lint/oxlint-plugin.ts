import { pathToFileURL } from "node:url";

import { definePlugin, defineRule, type ESTree } from "@oxlint/plugins";

const noServerFunctions = defineRule({
  meta: { type: "problem" },
  createOnce: (context) => ({
    ExpressionStatement(node) {
      if (node.directive === "use server") {
        context.report({
          node,
          message:
            "React server functions are public endpoints that decode their arguments before any check. Add an oRPC procedure to apps/server/src/shared/api.ts instead.",
        });
      }
    },
  }),
});

const noSatisfiesInStringify = defineRule({
  meta: { type: "problem" },
  createOnce: (context) => ({
    CallExpression({ callee, arguments: [value] }) {
      if (
        value?.type === "TSSatisfiesExpression" &&
        callee.type === "MemberExpression" &&
        callee.object.type === "Identifier" &&
        callee.object.name === "JSON" &&
        callee.property.type === "Identifier" &&
        callee.property.name === "stringify"
      ) {
        context.report({
          node: value,
          message:
            "Write JSON that has a schema with jsonCodec from @diorama-server/core/json-codec.",
        });
      }
    },
  }),
});

const modeOf = (path: string) => /\/modes\/([^/]+)\//.exec(path)?.[1];

const noModeImports = defineRule({
  meta: { type: "problem" },
  createOnce: (context) => {
    const check = (source: ESTree.Node | null) => {
      if (source?.type !== "Literal" || typeof source.value !== "string") return;
      if (!source.value.startsWith(".")) return;
      const imported = modeOf(new URL(source.value, pathToFileURL(context.filename)).pathname);
      if (imported === undefined || imported === modeOf(context.filename)) return;
      context.report({
        node: source,
        message:
          "Only a mode's own code can import from it. Use the Mode interface in apps/server/src/modes/mode.ts.",
      });
    };
    return {
      ImportDeclaration(node) {
        check(node.source);
      },
      TSImportType(node) {
        check(node.source);
      },
      ImportExpression(node) {
        check(node.source);
      },
      ExportNamedDeclaration(node) {
        check(node.source);
      },
      ExportAllDeclaration(node) {
        check(node.source);
      },
    };
  },
});

export default definePlugin({
  meta: { name: "diorama" },
  rules: {
    "no-mode-imports": noModeImports,
    "no-satisfies-in-stringify": noSatisfiesInStringify,
    "no-server-functions": noServerFunctions,
  },
});
