import { children, importOrigin, propertyName, staticString, unwrap, type Node } from "../ast.ts";
import { endsWithWords } from "../names.ts";
import { defineRule } from "../rule.ts";
import { spanCall } from "../spans.ts";

interface Options {
  /**
   * `unbounded` reports values that differ per request, going by `names` and by calls such as
   * `Date.now()`. `any` reports every value that isn't fixed at build time.
   */
  readonly values: "unbounded" | "any";
  /** Endings that mark a value as different for every request. */
  readonly names: ReadonlyArray<string>;
}

/** Calls that return something new each time. */
const FRESH_CALLS = new Set(["Date.now", "Math.random", "crypto.randomUUID", "performance.now"]);

export default defineRule<Options>({
  type: "problem",
  description: "Disallow runtime values that make a new span name for every request.",
  messages: {
    unbounded:
      "`{{value}}` differs per request, so this `{{api}}` name makes a new operation in the trace backend each time. Use a fixed name and pass the value as an attribute: `{ attributes: { key: value } }`.",
    any: "This `{{api}}` name depends on a runtime value. Use a fixed name and pass the value as an attribute: `{ attributes: { key: value } }`.",
  },
  defaults: {
    values: "unbounded",
    names: [
      "email",
      "message id",
      "order id",
      "request id",
      "session id",
      "thread id",
      "timestamp",
      "trace id",
      "url",
      "user id",
      "uuid",
    ],
  },
  schema: {
    values: { type: "string", enum: ["unbounded", "any"] },
    names: {
      type: "array",
      items: { type: "string" },
      description: "Name endings in lower-case words, such as `user id`. Replaces the default.",
    },
  },
  create(context, options) {
    const { sourceCode } = context;

    const isFreshCall = (node: Node): boolean => {
      if (node.type === "NewExpression") {
        return node.callee.type === "Identifier" && node.callee.name === "Date";
      }
      if (node.type !== "CallExpression") return false;
      const callee = unwrap(node.callee);
      if (callee.type !== "MemberExpression" || callee.object.type !== "Identifier") return false;
      return (
        FRESH_CALLS.has(`${callee.object.name}.${propertyName(callee)}`) &&
        importOrigin(sourceCode, callee.object) === undefined
      );
    };

    /** The value inside a name that is different for every request. */
    const unboundedValue = (raw: Node): Node | undefined => {
      const node = unwrap(raw);
      if (isFreshCall(node)) return node;
      if (node.type === "Identifier" || node.type === "MemberExpression") {
        const name = node.type === "Identifier" ? node.name : propertyName(node);
        const matches = options.names.some((ending) => endsWithWords(name ?? "", ending));
        return matches && staticString(sourceCode, node) === undefined ? node : undefined;
      }
      if (node.type === "TemplateLiteral" || node.type === "BinaryExpression") {
        for (const child of children(sourceCode, node)) {
          const found = unboundedValue(child);
          if (found !== undefined) return found;
        }
      }
      return undefined;
    };

    /** Whether the name visibly joins fixed text and a value that isn't fixed. */
    const isAssembled = (raw: Node): boolean => {
      const node = unwrap(raw);
      const joins =
        (node.type === "TemplateLiteral" && node.expressions.length > 0) ||
        (node.type === "BinaryExpression" && node.operator === "+");
      return joins && staticString(sourceCode, node) === undefined;
    };

    return {
      CallExpression(node) {
        const span = spanCall(sourceCode, node);
        if (span === undefined) return;
        const { api } = span;
        const found = unboundedValue(span.name);
        if (found !== undefined) {
          const value = sourceCode.getText(found);
          context.report({ node: found, messageId: "unbounded", data: { api, value } });
        } else if (options.values === "any" && isAssembled(span.name)) {
          context.report({ node: span.name, messageId: "any", data: { api } });
        }
      },
    };
  },
});
