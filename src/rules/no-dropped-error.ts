import {
  children,
  effectMember,
  isFunction,
  propertyName,
  unwrap,
  type FunctionNode,
  type Node,
} from "../ast.ts";
import { mayBeRecorded, ignoresFailure } from "../failures.ts";
import { defineRule } from "../rule.ts";

/** Operators whose handler result always replaces the error. */
const MAPS = new Set(["mapError", "mapErrorEager"]);
/** Operators whose handler may recover instead of failing again. */
const CATCHES = new Set(["catch", "catchEager", "catchCause"]);
/** Operators that take their handler in an options object, and the key it sits under. */
const HANDLER_KEYS: Record<string, string> = {
  try: "catch",
  tryPromise: "catch",
  mapBoth: "onFailure",
};
/** The original failure is already on record after one of these. */
const RECORDS = ["tapError", "tapCause", "tapErrorTag", "tapCauseIf", "withSpan"];
/** These fail with a value that carries nothing beyond "it was absent". */
const EMPTY_FAILURES = [
  "currentParentSpan",
  "currentSpan",
  "fromNullishOr",
  "fromNullOr",
  "fromOption",
  "fromUndefinedOr",
];
const EARLIER = new Set([...RECORDS, ...EMPTY_FAILURES]);

const returnsNew = (handler: FunctionNode) =>
  handler.body !== null && unwrap(handler.body).type === "NewExpression";

export default defineRule({
  type: "problem",
  description: "Require the original error to survive when a handler replaces it.",
  messages: {
    dropped:
      "This `{{api}}` handler replaces the failure without reading it, so the original error is lost. Take the error as a parameter and pass it on as `cause`, or record it first with `Effect.tapError`.",
  },
  defaults: {},
  create(context) {
    const { sourceCode } = context;

    /** Whether a handler fails again: `Effect.fail(...)`, or `yield*` of one or of a new error. */
    const failsAgain = (node: Node): boolean => {
      if (node.type === "CallExpression" && effectMember(sourceCode, node.callee) === "fail") {
        return true;
      }
      if (node.type === "YieldExpression" && node.argument !== null) {
        if (unwrap(node.argument).type === "NewExpression") return true;
      }
      return children(sourceCode, node).some(failsAgain);
    };

    return {
      CallExpression(node) {
        const member = effectMember(sourceCode, node.callee);
        if (member === undefined) return;
        const key = HANDLER_KEYS[member];
        const last = node.arguments.at(-1);
        if (last === undefined) return;
        let handler: Node | undefined;
        if (key !== undefined) {
          const options = unwrap(last);
          if (options.type !== "ObjectExpression") return;
          for (const property of options.properties) {
            if (property.type === "Property" && propertyName(property) === key) {
              handler = property.value;
            }
          }
        } else if (MAPS.has(member) || CATCHES.has(member)) {
          handler = unwrap(last);
        }
        if (handler === undefined || !isFunction(handler)) return;
        if (!ignoresFailure(sourceCode, handler)) return;
        if (CATCHES.has(member)) {
          if (!returnsNew(handler) && !(handler.body && failsAgain(handler.body))) return;
        }
        // `try` and `tryPromise` start the effect, so nothing can come before them.
        if (!member.startsWith("try") && mayBeRecorded(sourceCode, node, EARLIER)) return;
        context.report({
          node: handler,
          messageId: "dropped",
          data: { api: `Effect.${member}` },
        });
      },
    };
  },
});
