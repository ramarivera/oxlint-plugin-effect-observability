import { effectMember, propertyName, resolve, unwrap, type Node } from "../ast.ts";
import { defineRule, matchesAny } from "../rule.ts";

const RUNS = new Set([
  "runCallback",
  "runFork",
  "runPromise",
  "runPromiseExit",
  "runSync",
  "runSyncExit",
]);

interface Options {
  /** The files where Effect code meets the outside world. */
  readonly boundaries: ReadonlyArray<string>;
}

export default defineRule<Options>({
  type: "problem",
  description: "Keep run functions and managed runtimes in the files you name as boundaries.",
  messages: {
    run: "`{{api}}` starts a separate root fiber here, without the caller's parent span or services. Return the Effect and run it in a boundary file. For a callback inside an Effect, capture `Effect.context()` and call `{{api}}With`.",
    runtime:
      "`ManagedRuntime.make` belongs in a boundary file. Take the services from the context here and build the runtime once at the edge.",
    runtimeRun:
      "Running an Effect on a managed runtime belongs in a boundary file. Return the Effect from here.",
  },
  defaults: { boundaries: [] },
  required: ["boundaries"],
  schema: {
    boundaries: {
      type: "array",
      items: { type: "string" },
      description: "Globs for the files that may run Effects.",
    },
  },
  create(context, options) {
    if (matchesAny(context, options.boundaries)) return {};
    const { sourceCode } = context;

    const isManagedRuntime = (raw: Node): boolean => {
      const made = resolve(sourceCode, raw);
      return (
        made.type === "CallExpression" &&
        effectMember(sourceCode, made.callee, "ManagedRuntime") === "make"
      );
    };

    return {
      MemberExpression(node) {
        const member = propertyName(node);
        if (member === undefined) return;
        if (RUNS.has(member)) {
          if (effectMember(sourceCode, node) === member) {
            context.report({ node, messageId: "run", data: { api: `Effect.${member}` } });
          } else if (isManagedRuntime(unwrap(node.object))) {
            context.report({ node, messageId: "runtimeRun" });
          }
        } else if (effectMember(sourceCode, node, "ManagedRuntime") === "make") {
          context.report({ node, messageId: "runtime" });
        }
      },
    };
  },
});
