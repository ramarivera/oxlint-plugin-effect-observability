import type { SourceCode } from "@oxlint/plugins";

import { effectMember, effectReference, isFunction, pipeline, unwrap, type Node } from "./ast.ts";

/** Where each span constructor takes its name. */
const NAME_POSITIONS: Record<string, Record<string, "first" | "first-or-second">> = {
  Effect: {
    fn: "first",
    makeSpan: "first",
    makeSpanScoped: "first",
    useSpan: "first",
    withLogSpan: "first-or-second",
    withSpan: "first-or-second",
    withSpanScoped: "first-or-second",
  },
  Layer: { span: "first", withSpan: "first-or-second" },
  Stream: { withSpan: "first-or-second" },
  Channel: { withSpan: "first-or-second" },
};

export interface SpanCall {
  /** The API as written in a message, such as `Effect.withSpan`. */
  readonly api: string;
  readonly name: Node;
  readonly options: Node | undefined;
}

/** Reads the name and options out of a call that starts a span. */
export function spanCall(sourceCode: SourceCode, raw: Node): SpanCall | undefined {
  const node = unwrap(raw);
  if (node.type !== "CallExpression") return undefined;
  const reference = effectReference(sourceCode, node.callee);
  if (reference === undefined) return undefined;
  const position = NAME_POSITIONS[reference.module]?.[reference.member];
  if (position === undefined) return undefined;
  const api = `${reference.module}.${reference.member}`;
  const [first, second, third] = node.arguments;
  if (first === undefined) return undefined;
  if (api === "Effect.fn") {
    const isBody = ["FunctionExpression", "ArrowFunctionExpression", "ObjectExpression"];
    return isBody.includes(unwrap(first).type) ? undefined : { api, name: first, options: second };
  }
  // `withSpan(effect, name, options)` and `withSpan(name, options)` differ only in the first
  // argument. An options object in second place settles it, and so does a lone argument.
  const dataFirst =
    position === "first-or-second" &&
    second !== undefined &&
    !["ObjectExpression", "ArrowFunctionExpression"].includes(unwrap(second).type) &&
    !["Literal", "TemplateLiteral", "BinaryExpression"].includes(unwrap(first).type);
  return dataFirst ? { api, name: second, options: third } : { api, name: first, options: second };
}

/** The calls in `Effect.fn(name)(body, ...steps)`, or in the form without a name. */
export function effectFn(
  sourceCode: SourceCode,
  raw: Node,
):
  | {
      readonly kind: "named" | "unnamed" | "untraced";
      readonly call: Node;
      readonly steps: ReadonlyArray<Node>;
    }
  | undefined {
  const node = unwrap(raw);
  if (node.type !== "CallExpression") return undefined;
  const member = effectMember(sourceCode, node.callee);
  if (member === "fnUntraced") {
    return { kind: "untraced", call: node, steps: node.arguments.slice(1) };
  }
  if (member === "fn") return { kind: "unnamed", call: node, steps: node.arguments.slice(1) };
  const inner = unwrap(node.callee);
  if (inner.type !== "CallExpression" || effectMember(sourceCode, inner.callee) !== "fn") {
    return undefined;
  }
  return {
    kind: spanCall(sourceCode, inner) === undefined ? "unnamed" : "named",
    call: inner,
    steps: node.arguments.slice(1),
  };
}

/** The first `withSpan` among the steps of a pipe or of an `Effect.fn`. */
export function spanStep(sourceCode: SourceCode, steps: ReadonlyArray<Node>): SpanCall | undefined {
  for (const step of steps) {
    const span = spanCall(sourceCode, step);
    if (span !== undefined) return span;
  }
  return undefined;
}

/** The span that wraps an expression, from `Effect.withSpan(effect, ...)` or a pipe step. */
export function wrappingSpan(sourceCode: SourceCode, node: Node): SpanCall | undefined {
  const piped = pipeline(sourceCode, node);
  if (piped !== undefined) {
    return spanStep(sourceCode, piped.steps) ?? wrappingSpan(sourceCode, piped.value);
  }
  return spanCall(sourceCode, node);
}

/** A body like `function* () { return yield* other() }`, where the span belongs to `other`. */
function onlyForwards(body: Node | undefined): boolean {
  const fn = body && unwrap(body);
  if (!isFunction(fn) || fn.body?.type !== "BlockStatement") return false;
  const [statement, ...rest] = fn.body.body;
  if (statement === undefined || rest.length > 0) return false;
  const result =
    statement.type === "ReturnStatement"
      ? statement.argument
      : statement.type === "ExpressionStatement"
        ? statement.expression
        : null;
  return result !== null && unwrap(result).type === "YieldExpression";
}

/**
 * Whether the expression is an `Effect.gen` that does work of its own and has no span. A pipe step
 * from the project's own code could add one, so such a pipe never counts.
 */
export function isBareGenerator(sourceCode: SourceCode, raw: Node): boolean {
  const node = unwrap(raw);
  const piped = pipeline(sourceCode, node);
  if (piped !== undefined) {
    const known = piped.steps.every((step) => {
      const call = unwrap(step);
      return effectReference(sourceCode, call.type === "CallExpression" ? call.callee : call);
    });
    return (
      known &&
      spanStep(sourceCode, piped.steps) === undefined &&
      isBareGenerator(sourceCode, piped.value)
    );
  }
  return (
    node.type === "CallExpression" &&
    effectMember(sourceCode, node.callee) === "gen" &&
    !onlyForwards(node.arguments.at(-1))
  );
}
