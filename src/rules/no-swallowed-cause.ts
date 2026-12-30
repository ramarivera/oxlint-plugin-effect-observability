import { children, effectMember, isFunction, propertyName, unwrap, type Node } from "../ast.ts";
import { mayBeRecorded, ignoresFailure } from "../failures.ts";
import { defineRule } from "../rule.ts";

const CATCHES = new Set(["catchCause", "catchDefect"]);
const MATCHES = new Set(["matchCause", "matchCauseEager", "matchCauseEffect"]);
const RECORDS = new Set(["tapCause", "tapCauseIf", "tapDefect", "withSpan"]);

interface Options {
  /** `ignoreCause` says in its name what it does, so it is accepted unless you opt in. */
  readonly ignoreCause: "allow" | "report";
}

export default defineRule<Options>({
  type: "problem",
  description: "Disallow discarding a full cause, defects included, without recording it.",
  hasSuggestions: true,
  messages: {
    handler:
      "This `Effect.{{api}}` handler never reads its argument, so the cause is lost and a crash looks the same as an expected failure. Log it with `Effect.logError(message, cause)`, or handle only expected errors with `Effect.catchTags`.",
    ignored:
      "`Effect.ignoreCause` discards crashes without a record. Write `Effect.ignoreCause({ log: true })`, or use `Effect.ignore` to discard only expected failures.",
    log: "Log the cause with `{ log: true }`.",
  },
  defaults: { ignoreCause: "allow" },
  schema: {
    ignoreCause: {
      type: "string",
      enum: ["allow", "report"],
      description: "Whether `Effect.ignoreCause` without `log` counts as a deliberate choice.",
    },
  },
  create(context, options) {
    const { sourceCode } = context;

    /** A handler that fails again belongs to `no-dropped-error`. */
    const failsAgain = (node: Node): boolean =>
      (node.type === "CallExpression" &&
        ["fail", "die", "failCause"].includes(effectMember(sourceCode, node.callee) ?? "")) ||
      children(sourceCode, node).some(failsAgain);

    const checkHandler = (call: Node, api: string, raw: Node | undefined) => {
      const handler = raw && unwrap(raw);
      if (!isFunction(handler) || !ignoresFailure(sourceCode, handler)) return;
      if (handler.body !== null && failsAgain(handler.body)) return;
      if (mayBeRecorded(sourceCode, call, RECORDS)) return;
      context.report({ node: handler, messageId: "handler", data: { api } });
    };

    return {
      CallExpression(node) {
        const member = effectMember(sourceCode, node.callee);
        if (member === undefined) return;
        const last = node.arguments.at(-1);
        if (CATCHES.has(member)) checkHandler(node, member, last);
        if (!MATCHES.has(member) || last === undefined) return;
        const handlers = unwrap(last);
        if (handlers.type !== "ObjectExpression") return;
        for (const property of handlers.properties) {
          if (property.type === "Property" && propertyName(property) === "onFailure") {
            checkHandler(node, member, property.value);
          }
        }
      },
      MemberExpression(node) {
        if (options.ignoreCause === "allow") return;
        if (effectMember(sourceCode, node) !== "ignoreCause") return;
        const call =
          node.parent.type === "CallExpression" && node.parent.callee === node
            ? node.parent
            : undefined;
        const last = call?.arguments.at(-1);
        const settings = last && unwrap(last);
        if (settings?.type === "ObjectExpression") {
          const logs = settings.properties.some(
            (property) =>
              property.type === "SpreadElement" ||
              (propertyName(property) === "log" &&
                !(property.value.type === "Literal" && property.value.value === false)),
          );
          if (logs) return;
        } else if (call !== undefined && call.arguments.length > 1) {
          return;
        }
        if (mayBeRecorded(sourceCode, call ?? node, RECORDS)) return;
        context.report({
          node,
          messageId: "ignored",
          ...(call === undefined
            ? {
                suggest: [
                  {
                    messageId: "log",
                    fix: (fixer) => fixer.insertTextAfter(node, "({ log: true })"),
                  },
                ],
              }
            : {}),
        });
      },
    };
  },
});
