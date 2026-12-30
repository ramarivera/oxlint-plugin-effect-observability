import type { ESTree, SourceCode, Variable } from "@oxlint/plugins";

export type Node = ESTree.Node;
export type FunctionNode = ESTree.ArrowFunctionExpression | ESTree.Function;

/** How many `const` hops a lookup follows before it gives up. */
const MAX_HOPS = 8;

/** Drops the wrappers that change a type or a grouping but not the value. */
export function unwrap(node: Node): Node {
  let current = node;
  while (
    current.type === "ParenthesizedExpression" ||
    current.type === "TSAsExpression" ||
    current.type === "TSSatisfiesExpression" ||
    current.type === "TSNonNullExpression" ||
    current.type === "TSTypeAssertion" ||
    current.type === "TSInstantiationExpression" ||
    current.type === "ChainExpression"
  ) {
    current = current.expression;
  }
  return current;
}

export const isFunction = (node: Node | null | undefined): node is FunctionNode =>
  node?.type === "ArrowFunctionExpression" ||
  node?.type === "FunctionExpression" ||
  node?.type === "FunctionDeclaration";

/** The static name of a property key or a member access, or `undefined` for a computed one. */
export function propertyName(node: {
  readonly computed: boolean;
  readonly key?: Node;
  readonly property?: Node;
}): string | undefined {
  const key = node.key ?? node.property;
  if (key === undefined) return undefined;
  if (key.type === "Literal") return typeof key.value === "string" ? key.value : undefined;
  return !node.computed && key.type === "Identifier" ? key.name : undefined;
}

export function findVariable(sourceCode: SourceCode, node: Node): Variable | undefined {
  if (node.type !== "Identifier") return undefined;
  let scope: ReturnType<SourceCode["getScope"]> | null = sourceCode.getScope(node);
  while (scope !== null) {
    const variable = scope.set.get(node.name);
    if (variable !== undefined) return variable;
    scope = scope.upper;
  }
  return undefined;
}

interface ImportOrigin {
  readonly source: string;
  /** The exported name, or `*` for a namespace import. */
  readonly name: string;
}

export function importOrigin(sourceCode: SourceCode, node: Node): ImportOrigin | undefined {
  const definition = findVariable(sourceCode, node)?.defs[0];
  if (definition?.type !== "ImportBinding" || definition.parent?.type !== "ImportDeclaration") {
    return undefined;
  }
  const source = definition.parent.source.value;
  const specifier = definition.node;
  if (specifier.type === "ImportNamespaceSpecifier") return { source, name: "*" };
  if (specifier.type === "ImportDefaultSpecifier") return { source, name: "default" };
  if (specifier.type !== "ImportSpecifier") return undefined;
  const { imported } = specifier;
  return { source, name: imported.type === "Identifier" ? imported.name : imported.value };
}

export interface EffectReference {
  /** The Effect module, such as `Effect` or `Layer`. */
  readonly module: string;
  /** The export of that module, such as `withSpan`. */
  readonly member: string;
}

const lastSegment = (source: string) => source.slice(source.lastIndexOf("/") + 1);

/**
 * Resolves `Effect.fn` and its other spellings through the file's imports, so a local value that
 * happens to be called `Effect` never matches.
 */
export function effectReference(sourceCode: SourceCode, raw: Node): EffectReference | undefined {
  const node = unwrap(raw);
  if (node.type === "Identifier") {
    const origin = importOrigin(sourceCode, node);
    return origin !== undefined && origin.name !== "*" && origin.source.startsWith("effect/")
      ? { module: lastSegment(origin.source), member: origin.name }
      : undefined;
  }
  if (node.type !== "MemberExpression") return undefined;
  const member = propertyName(node);
  if (member === undefined) return undefined;
  const object = unwrap(node.object);
  if (object.type === "Identifier") {
    const origin = importOrigin(sourceCode, object);
    if (origin === undefined) return undefined;
    if (origin.name === "*") {
      return origin.source.startsWith("effect/")
        ? { module: lastSegment(origin.source), member }
        : undefined;
    }
    return origin.source === "effect" || origin.source.startsWith("effect/")
      ? { module: origin.name, member }
      : undefined;
  }
  if (object.type === "MemberExpression") {
    const module = propertyName(object);
    const origin = importOrigin(sourceCode, unwrap(object.object));
    if (module !== undefined && origin?.source === "effect" && origin.name === "*") {
      return { module, member };
    }
  }
  return undefined;
}

/** The member of `module` this node refers to, such as `fn` for `Effect.fn`. */
export function effectMember(
  sourceCode: SourceCode,
  node: Node,
  module = "Effect",
): string | undefined {
  const reference = effectReference(sourceCode, node);
  return reference?.module === module ? reference.member : undefined;
}

/** The initializer of a `const name = ...`, or `undefined` for anything that can be reassigned. */
function constInitializer(sourceCode: SourceCode, node: Node): Node | undefined {
  const variable = findVariable(sourceCode, node);
  const definition = variable?.defs[0];
  if (variable?.defs.length !== 1 || definition === undefined) return undefined;
  if (definition.type === "FunctionName") return definition.node;
  if (
    definition.type !== "Variable" ||
    definition.node.type !== "VariableDeclarator" ||
    definition.node.id.type !== "Identifier" ||
    definition.parent?.type !== "VariableDeclaration" ||
    definition.parent.kind !== "const"
  ) {
    return undefined;
  }
  return definition.node.init ?? undefined;
}

/** Follows `const` aliases inside the file to the expression that made the value. */
export function resolve(sourceCode: SourceCode, raw: Node): Node {
  let node = unwrap(raw);
  for (let hop = 0; hop < MAX_HOPS && node.type === "Identifier"; hop++) {
    const initializer = constInitializer(sourceCode, node);
    if (initializer === undefined) return node;
    node = unwrap(initializer);
  }
  return node;
}

/** The text of a string that is fixed at build time, following `const` aliases. */
export function staticString(sourceCode: SourceCode, raw: Node): string | undefined {
  const node = resolve(sourceCode, raw);
  if (node.type === "Literal") return typeof node.value === "string" ? node.value : undefined;
  if (node.type === "TemplateLiteral") {
    let text = "";
    for (const [index, quasi] of node.quasis.entries()) {
      text += quasi.value.cooked ?? "";
      const expression = node.expressions[index];
      if (expression === undefined) continue;
      const part = staticString(sourceCode, expression);
      if (part === undefined) return undefined;
      text += part;
    }
    return text;
  }
  if (node.type === "BinaryExpression" && node.operator === "+") {
    const left = staticString(sourceCode, node.left);
    const right = staticString(sourceCode, node.right);
    return left === undefined || right === undefined ? undefined : left + right;
  }
  return undefined;
}

const isNode = (value: unknown): value is Node =>
  typeof value === "object" && value !== null && "type" in value && typeof value.type === "string";

export function children(sourceCode: SourceCode, node: Node): ReadonlyArray<Node> {
  const keys = sourceCode.visitorKeys[node.type] ?? [];
  return keys.flatMap((key) => {
    const value: unknown = Reflect.get(node, key);
    return (Array.isArray(value) ? value : [value]).filter(isNode);
  });
}

/** Whether `test` holds for the node or anything below it. */
export function some(sourceCode: SourceCode, node: Node, test: (node: Node) => boolean): boolean {
  return test(node) || children(sourceCode, node).some((child) => some(sourceCode, child, test));
}

/** The expressions a function returns, leaving out the ones that belong to functions inside it. */
export function returnedExpressions(sourceCode: SourceCode, fn: FunctionNode): ReadonlyArray<Node> {
  if (fn.body === null) return [];
  if (fn.body.type !== "BlockStatement") return [unwrap(fn.body)];
  const found: Array<Node> = [];
  const visit = (node: Node): void => {
    if (isFunction(node)) return;
    if (node.type === "ReturnStatement") {
      if (node.argument !== null) found.push(unwrap(node.argument));
      return;
    }
    for (const child of children(sourceCode, node)) visit(child);
  };
  visit(fn.body);
  return found;
}

/** The value being piped and its steps, for both `value.pipe(...)` and `pipe(value, ...)`. */
export function pipeline(
  sourceCode: SourceCode,
  raw: Node,
): { readonly value: Node; readonly steps: ReadonlyArray<Node> } | undefined {
  const node = unwrap(raw);
  if (node.type !== "CallExpression") return undefined;
  const callee = unwrap(node.callee);
  if (callee.type === "MemberExpression" && propertyName(callee) === "pipe") {
    return { value: unwrap(callee.object), steps: node.arguments };
  }
  if (callee.type !== "Identifier") return undefined;
  const origin = importOrigin(sourceCode, callee);
  const [value, ...steps] = node.arguments;
  return origin?.name === "pipe" && origin.source.startsWith("effect") && value !== undefined
    ? { value, steps }
    : undefined;
}

/** The body and the steps after it in `Effect.fn(name)(body, ...steps)` and its variants. */
function functionSteps(
  sourceCode: SourceCode,
  node: Node,
): { readonly value: Node; readonly steps: ReadonlyArray<Node> } | undefined {
  if (node.type !== "CallExpression") return undefined;
  const callee = unwrap(node.callee);
  const member = effectMember(
    sourceCode,
    callee.type === "CallExpression" ? callee.callee : callee,
  );
  const [value, ...steps] = node.arguments;
  return (member === "fn" || member === "fnUntraced") && value !== undefined
    ? { value, steps }
    : undefined;
}

/** The step that runs just before `step` in the same pipe or `Effect.fn`. */
export function previousStep(sourceCode: SourceCode, step: Node): Node | undefined {
  if (step.parent === null) return undefined;
  const steps = pipeline(sourceCode, step.parent) ?? functionSteps(sourceCode, step.parent);
  const index = steps?.steps.indexOf(step) ?? -1;
  if (steps === undefined || index < 0) return undefined;
  return index === 0 ? steps.value : steps.steps[index - 1];
}

/** Every read of the function's parameter, or `undefined` when it isn't one plain name. */
export function parameterReads(
  sourceCode: SourceCode,
  fn: FunctionNode,
): ReadonlyArray<Node> | undefined {
  const [parameter] = fn.params;
  if (parameter === undefined) return [];
  if (parameter.type !== "Identifier") return undefined;
  const variable = sourceCode
    .getDeclaredVariables(fn)
    .find((candidate) => candidate.identifiers.some((name) => name === parameter));
  return variable?.references.map((reference) => reference.identifier);
}
