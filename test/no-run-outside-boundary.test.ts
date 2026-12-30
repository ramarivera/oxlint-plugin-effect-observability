import { rule, tester } from "./tester.ts";

const imports = 'import { Effect, ManagedRuntime } from "effect";\n';
const options = [{ boundaries: ["src/main.ts", "src/edge/**"] }];

tester.run("no-run-outside-boundary", rule("no-run-outside-boundary"), {
  valid: [
    { options, filename: "src/main.ts", code: `${imports}Effect.runPromise(program);` },
    { options, filename: "src/edge/worker.ts", code: `${imports}ManagedRuntime.make(layer);` },
    { options, filename: "src/users.test.ts", code: `${imports}Effect.runSync(program);` },
    {
      name: "the variant that carries the caller's context",
      options,
      filename: "src/users.ts",
      code: `${imports}Effect.runForkWith(context)(program);`,
    },
    {
      name: "another object with a runSync method",
      options,
      filename: "src/users.ts",
      code: "shell.runSync('ls');",
    },
  ],
  invalid: [
    {
      options,
      filename: "src/users.ts",
      code: `${imports}Effect.runPromise(program);`,
      errors: [{ messageId: "run", data: { api: "Effect.runPromise" } }],
    },
    {
      name: "a run function passed along",
      options,
      filename: "src/users.ts",
      code: `${imports}program.pipe(Effect.runFork);`,
      errors: [{ messageId: "run" }],
    },
    {
      options,
      filename: "src/users.ts",
      code: `${imports}const runtime = ManagedRuntime.make(layer);\nruntime.runPromise(program);`,
      errors: [{ messageId: "runtime" }, { messageId: "runtimeRun" }],
    },
  ],
});
