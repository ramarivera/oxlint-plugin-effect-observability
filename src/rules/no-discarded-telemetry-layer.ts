import {
  effectMember,
  importOrigin,
  isFunction,
  pipeline,
  resolve,
  returnedExpressions,
  some,
  unwrap,
  type Node,
} from "../ast.ts";
import { defineRule } from "../rule.ts";

/** Modules whose layers carry a tracer or a logger in their output. */
const TELEMETRY_MODULES = new Set(["Logger", "Otlp", "OtlpLogger", "OtlpTracer", "Tracer"]);
const MAX_DEPTH = 6;

export default defineRule({
  type: "problem",
  description: "Disallow throwing away the tracer or logger that a telemetry layer provides.",
  messages: {
    discarded:
      "This builds a telemetry layer and then provides nothing from it, so no span or log reaches it. Provide the layer itself: `Effect.provide(program, telemetryLayer)` or `Layer.provideMerge(telemetryLayer)`.",
  },
  defaults: {},
  create(context) {
    const { sourceCode } = context;

    const isTelemetry = (node: Node, depth = 0): boolean =>
      some(sourceCode, node, (inner) => {
        if (inner.type !== "Identifier") return false;
        const origin = importOrigin(sourceCode, inner);
        if (origin !== undefined) {
          if (origin.source.startsWith("@effect/opentelemetry")) return true;
          if (!origin.source.startsWith("effect")) return false;
          const module = origin.source.slice(origin.source.lastIndexOf("/") + 1);
          return TELEMETRY_MODULES.has(origin.name === "*" ? module : origin.name);
        }
        const made = resolve(sourceCode, inner);
        return made !== inner && depth < MAX_DEPTH && isTelemetry(made, depth + 1);
      });

    const isEmptyLayer = (raw: Node): boolean => {
      const node = resolve(sourceCode, raw);
      return effectMember(sourceCode, node, "Layer") === "empty";
    };

    const returnsEmptyLayer = (raw: Node | undefined): boolean => {
      const handler = raw && unwrap(raw);
      if (!isFunction(handler)) return false;
      const results = returnedExpressions(sourceCode, handler);
      return results.length > 0 && results.every(isEmptyLayer);
    };

    /** `Layer.build(layer)`, on its own or with pipe steps after it. */
    const builtLayer = (raw: Node | undefined): Node | undefined => {
      if (raw === undefined) return undefined;
      const node = unwrap(raw);
      const piped = pipeline(sourceCode, node);
      if (piped !== undefined) {
        const [step] = piped.steps;
        return step !== undefined && effectMember(sourceCode, step, "Layer") === "build"
          ? piped.value
          : builtLayer(piped.value);
      }
      return node.type === "CallExpression" &&
        effectMember(sourceCode, node.callee, "Layer") === "build"
        ? node.arguments[0]
        : undefined;
    };

    /** What came before this step in its pipe. */
    const pipedValue = (step: Node): Node | undefined =>
      step.parent === null ? undefined : pipeline(sourceCode, step.parent)?.value;

    return {
      CallExpression(node) {
        const member = effectMember(sourceCode, node.callee, "Layer");
        const [first, second] = node.arguments;
        let source: Node | undefined;
        if (member === "flatMap") {
          if (!returnsEmptyLayer(second ?? first)) return;
          source = second === undefined ? pipedValue(node) : first;
        } else if (member === "effectDiscard") {
          source = builtLayer(first);
        }
        if (source !== undefined && isTelemetry(source)) {
          context.report({ node, messageId: "discarded" });
        }
      },
    };
  },
});
