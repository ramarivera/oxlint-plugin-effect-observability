import { isFunction, returnedExpressions, staticString, type Node } from "../ast.ts";
import { containsWords, sameWords } from "../names.ts";
import { defineRule } from "../rule.ts";
import { serviceMethods } from "../services.ts";
import { effectFn, spanCall, spanStep, wrappingSpan } from "../spans.ts";

interface Options {
  /**
   * `method` reports a name that never mentions the method, or that is the name of another method
   * of the service. Casing and prefixes don't matter. `service-and-method` wants exactly
   * `Service.method`.
   */
  readonly compare: "service-and-method" | "method";
  /** Span prefixes to accept for a service in place of its class name. */
  readonly prefixes: Readonly<Record<string, string>>;
}

interface Entry {
  readonly owner: string;
  /** One implementation can back several methods, so a name is wrong only if it fits none. */
  readonly accepted: Array<string>;
  readonly siblings: ReadonlyArray<string>;
}

const methodOf = (name: string) => name.slice(name.lastIndexOf(".") + 1);

/** Whether the span name says which method it covers, going by the words in both. */
function mentions(actual: string, method: string): boolean {
  if (containsWords(actual, method)) return true;
  // `list` for `listFor` is a shortened name, not a wrong one.
  return containsWords(method, methodOf(actual));
}

/** Swaps the method in a name, keeping a prefix that already points at the service. */
function renamed(actual: string, owner: string): string {
  const prefix = actual.slice(0, Math.max(0, actual.lastIndexOf(".")));
  const service = owner.slice(0, owner.lastIndexOf("."));
  const fits = prefix !== "" && (containsWords(prefix, service) || containsWords(service, prefix));
  return fits ? `${prefix}.${methodOf(owner)}` : owner;
}

export default defineRule<Options>({
  type: "problem",
  description: "Require a service method's span to be named after that service and method.",
  hasSuggestions: true,
  messages: {
    mismatch: 'This span is named "{{actual}}" but it covers `{{owner}}`. Name it "{{expected}}".',
    rename: 'Rename the span to "{{expected}}".',
  },
  defaults: { compare: "method", prefixes: {} },
  schema: {
    compare: { type: "string", enum: ["service-and-method", "method"] },
    prefixes: { type: "object", additionalProperties: { type: "string" } },
  },
  create(context, options) {
    const { sourceCode } = context;
    const spans = new Map<Node, Entry>();

    const spanName = (value: Node): Node | undefined => {
      const fn = effectFn(sourceCode, value);
      if (fn !== undefined) {
        return fn.kind === "named"
          ? spanCall(sourceCode, fn.call)?.name
          : spanStep(sourceCode, fn.steps)?.name;
      }
      if (isFunction(value)) {
        const results = returnedExpressions(sourceCode, value);
        const [only] = results;
        return results.length === 1 && only !== undefined
          ? wrappingSpan(sourceCode, only)?.name
          : undefined;
      }
      return wrappingSpan(sourceCode, value)?.name;
    };

    const collect = (node: Parameters<typeof serviceMethods>[1]) => {
      for (const { service, method, siblings, value } of serviceMethods(sourceCode, node)) {
        const name = spanName(value);
        if (name === undefined) continue;
        const entry = spans.get(name) ?? { owner: `${service}.${method}`, accepted: [], siblings };
        entry.accepted.push(`${options.prefixes[service] ?? service}.${method}`);
        spans.set(name, entry);
      }
    };

    return {
      CallExpression: collect,
      ClassDeclaration: collect,
      ClassExpression: collect,
      "Program:exit"() {
        for (const [node, { owner, accepted, siblings }] of spans) {
          const actual = staticString(sourceCode, node);
          if (actual === undefined || accepted.includes(actual)) continue;
          // A stub shared by several methods has no single method to be named after.
          if (new Set(accepted.map(methodOf)).size > 1) continue;
          if (options.compare === "method") {
            const methods = accepted.map(methodOf);
            const names = (method: string) => sameWords(method, methodOf(actual));
            const isSibling = siblings.some(names) && !methods.some(names);
            if (!isSibling && methods.some((method) => mentions(actual, method))) continue;
          }
          const [exact = owner] = accepted;
          const expected = options.compare === "method" ? renamed(actual, owner) : exact;
          const data = { actual, owner, expected };
          const literal = node.type === "Literal";
          context.report({
            node,
            messageId: "mismatch",
            data,
            ...(literal
              ? {
                  suggest: [
                    {
                      messageId: "rename",
                      data,
                      fix: (fixer) => fixer.replaceText(node, JSON.stringify(expected)),
                    },
                  ],
                }
              : {}),
          });
        }
      },
    };
  },
});
