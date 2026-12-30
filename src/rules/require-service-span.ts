import { defineRule } from "../rule.ts";
import { serviceMethods } from "../services.ts";
import { effectFn, isBareGenerator, spanStep } from "../spans.ts";

interface Options {
  /** `fnUntraced` says in its name that there is no span, so it is accepted unless you opt in. */
  readonly untraced: "allow" | "report";
}

export default defineRule<Options>({
  type: "suggestion",
  description: "Require a named span on every public service method.",
  fixable: true,
  messages: {
    unnamed:
      'This service method calls `Effect.fn` without a name, which starts no span. Write `Effect.fn("{{name}}")(function* () { ... })`.',
    untraced:
      'This service method uses `Effect.fnUntraced`, so it never shows up in a trace. Write `Effect.fn("{{name}}")(function* () { ... })`.',
    value:
      'This service effect runs without a span. Add `.pipe(Effect.withSpan("{{name}}"))` to the `Effect.gen`.',
  },
  defaults: { untraced: "allow" },
  schema: {
    untraced: {
      type: "string",
      enum: ["allow", "report"],
      description: "Whether `Effect.fnUntraced` counts as a deliberate choice.",
    },
  },
  create(context, options) {
    const { sourceCode } = context;
    const seen = new Set<unknown>();

    const check = (node: Parameters<typeof serviceMethods>[1]) => {
      for (const { service, method, key, value } of serviceMethods(sourceCode, node)) {
        if (seen.has(key)) continue;
        seen.add(key);
        const data = { name: `${service}.${method}` };
        const fn = effectFn(sourceCode, value);

        if (fn !== undefined) {
          if (fn.kind === "named" || spanStep(sourceCode, fn.steps) !== undefined) continue;
          if (fn.kind === "untraced") {
            if (options.untraced === "report") {
              context.report({ node: key, messageId: "untraced", data });
            }
            continue;
          }
          const { call } = fn;
          context.report({
            node: key,
            messageId: "unnamed",
            data,
            fix(fixer) {
              // `Effect.fn({ options })(body)` has no safe one-place edit.
              if (call !== value || call.type !== "CallExpression") return null;
              return fixer.insertTextAfter(call.callee, `(${JSON.stringify(data.name)})`);
            },
          });
          continue;
        }

        // `effecttsgo/effect-fn-opportunity` already reports functions that return `Effect.gen`.
        if (isBareGenerator(sourceCode, value)) {
          context.report({ node: key, messageId: "value", data });
        }
      }
    };

    return { CallExpression: check, ClassDeclaration: check, ClassExpression: check };
  },
});
