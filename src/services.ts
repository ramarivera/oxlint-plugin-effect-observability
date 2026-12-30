import type { ESTree, SourceCode } from "@oxlint/plugins";

import {
  effectMember,
  effectReference,
  isFunction,
  pipeline,
  propertyName,
  resolve,
  returnedExpressions,
  unwrap,
  type Node,
} from "./ast.ts";

export interface ServiceMethod {
  readonly service: string;
  readonly method: string;
  /** Every method the same object publishes. */
  readonly siblings: ReadonlyArray<string>;
  /** The key that publishes the method. */
  readonly key: Node;
  /** The expression that makes the method, after following `const` aliases in the file. */
  readonly value: Node;
}

const MAX_DEPTH = 8;

/** Steps that change what the effect succeeds with, so the service object is no longer visible. */
const REPLACES_SUCCESS = new Set(["map", "flatMap", "andThen", "as", "asVoid", "match", "option"]);

/** The class behind `class X extends Context.Service<X>()("key", { make })`. */
function serviceDeclaration(
  sourceCode: SourceCode,
  node: ESTree.Class,
): { readonly name: string; readonly options: Node | undefined } | undefined {
  if (node.id === null || node.superClass === null) return undefined;
  let call = unwrap(node.superClass);
  if (call.type !== "CallExpression") return undefined;
  const options = call.arguments[1];
  while (call.type === "CallExpression") call = unwrap(call.callee);
  return effectMember(sourceCode, call, "Context") === "Service"
    ? { name: node.id.name, options }
    : undefined;
}

function enclosingClass(node: Node): ESTree.Class | undefined {
  let current: Node | null = node.parent;
  while (current !== null) {
    if (current.type === "ClassDeclaration" || current.type === "ClassExpression") return current;
    current = current.parent;
  }
  return undefined;
}

function makeOption(sourceCode: SourceCode, service: ESTree.Class): Node | undefined {
  const options = serviceDeclaration(sourceCode, service)?.options;
  const object = options === undefined ? undefined : unwrap(options);
  if (object?.type !== "ObjectExpression") return undefined;
  for (const property of object.properties) {
    if (property.type === "Property" && propertyName(property) === "make") return property.value;
  }
  return undefined;
}

/** The objects an expression provides as a service, seen through effects, factories and `X.of`. */
function implementations(
  sourceCode: SourceCode,
  raw: Node,
  depth = 0,
): ReadonlyArray<ESTree.ObjectExpression> {
  if (depth > MAX_DEPTH) return [];
  const follow = (next: Node) => implementations(sourceCode, next, depth + 1);
  const node = resolve(sourceCode, raw);
  if (node.type === "ObjectExpression") return [node];
  if (isFunction(node)) return returnedExpressions(sourceCode, node).flatMap(follow);
  if (node.type === "ConditionalExpression") {
    return [...follow(node.consequent), ...follow(node.alternate)];
  }
  if (node.type === "MemberExpression") {
    if (node.object.type !== "ThisExpression" || propertyName(node) !== "make") return [];
    const service = enclosingClass(node);
    const make = service && makeOption(sourceCode, service);
    return make === undefined ? [] : follow(make);
  }
  const piped = pipeline(sourceCode, node);
  if (piped !== undefined) {
    const replaced = piped.steps.some((step) => {
      const call = unwrap(step);
      const callee = call.type === "CallExpression" ? call.callee : call;
      return REPLACES_SUCCESS.has(effectMember(sourceCode, callee) ?? "");
    });
    return replaced ? [] : follow(piped.value);
  }
  if (node.type !== "CallExpression") return [];

  const [first] = node.arguments;
  const callee = unwrap(node.callee);
  const reference = effectReference(sourceCode, callee);
  if (reference?.module === "Effect") {
    const makes = ["gen", "succeed", "sync", "suspend", "fn", "fnUntraced"];
    return makes.includes(reference.member) && first !== undefined ? follow(first) : [];
  }
  // `Effect.fn("name")(function* () { ... })`
  if (callee.type === "CallExpression") {
    return effectMember(sourceCode, callee.callee) === "fn" && first !== undefined
      ? follow(first)
      : [];
  }
  if (callee.type === "MemberExpression") {
    return propertyName(callee) === "of" && first !== undefined ? follow(first) : [];
  }
  const factory = resolve(sourceCode, callee);
  return factory === callee ? [] : follow(factory);
}

/** The name of the service passed to `Layer.effect(X, ...)`. */
function serviceName(sourceCode: SourceCode, raw: Node): string | undefined {
  const node = unwrap(raw);
  if (node.type === "Identifier") return node.name;
  if (node.type === "MemberExpression") return propertyName(node);
  if (node.type !== "ThisExpression") return undefined;
  const service = enclosingClass(node);
  return service && serviceDeclaration(sourceCode, service)?.name;
}

/**
 * The service methods whose implementation is visible in this file. Methods come from
 * `Layer.effect`, `Layer.succeed`, `Layer.sync` and the `make` option of a service class.
 */
export function serviceMethods(
  sourceCode: SourceCode,
  node: ESTree.CallExpression | ESTree.Class,
): ReadonlyArray<ServiceMethod> {
  let service: string | undefined;
  let implementation: Node | undefined;
  if (node.type !== "CallExpression") {
    service = serviceDeclaration(sourceCode, node)?.name;
    implementation = makeOption(sourceCode, node);
  } else {
    // Both `Layer.effect(X, make)` and `Layer.effect(X)(make)`.
    const curried = unwrap(node.callee);
    const inner = curried.type === "CallExpression" ? curried : node;
    const constructor = effectMember(sourceCode, inner.callee, "Layer");
    if (!["effect", "succeed", "sync"].includes(constructor ?? "")) return [];
    const [key] = inner.arguments;
    if (key === undefined) return [];
    service = serviceName(sourceCode, key);
    implementation = inner === node ? node.arguments[1] : node.arguments[0];
  }
  if (service === undefined || implementation === undefined) return [];

  const name = service;
  return implementations(sourceCode, implementation).flatMap((object) => {
    const siblings = object.properties.flatMap((property) =>
      property.type === "Property" ? (propertyName(property) ?? []) : [],
    );
    return object.properties.flatMap((property): ReadonlyArray<ServiceMethod> => {
      if (property.type !== "Property" || property.kind !== "init") return [];
      const method = propertyName(property);
      if (method === undefined) return [];
      const value = resolve(sourceCode, property.value);
      return [{ service: name, method, siblings, key: property.key, value }];
    });
  });
}
