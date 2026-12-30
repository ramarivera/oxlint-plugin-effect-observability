import { imports, rule, tester } from "./tester.ts";

const code = (body: string) => `${imports}${body}`;
const report = [{ ignoreCause: "report" }];

tester.run("no-swallowed-cause", rule("no-swallowed-cause"), {
  valid: [
    code('load.pipe(Effect.catchCause((cause) => Effect.logError("load failed", cause)));'),
    code("load.pipe(Effect.tapCause(record), Effect.catchCause(() => Effect.succeed(0)));"),
    {
      name: "a cause that already went somewhere through the exit",
      code: code(
        "load.pipe(Effect.onExit((exit) => Deferred.done(done, exit)), Effect.catchCause(() => Effect.void));",
      ),
    },
    {
      name: "expected errors only",
      code: code("load.pipe(Effect.catch(() => Effect.succeed(0)));"),
    },
    { name: "a handler that isn't visible", code: code("load.pipe(Effect.catchCause(recover));") },
    {
      name: "a handler that fails again",
      code: code("load.pipe(Effect.catchCause(() => Effect.fail(1)));"),
    },
    { name: "ignoreCause is a stated choice", code: code("load.pipe(Effect.ignoreCause);") },
    {
      name: "ignoreCause that logs",
      options: report,
      code: code("load.pipe(Effect.ignoreCause({ log: true }));"),
    },
    {
      name: "ignoreCause after a tap",
      options: report,
      code: code("load.pipe(Effect.tapCause(record), Effect.ignoreCause);"),
    },
  ],
  invalid: [
    {
      code: code("load.pipe(Effect.catchCause(() => Effect.succeed(0)));"),
      errors: [{ messageId: "handler", data: { api: "catchCause" } }],
    },
    {
      name: "a log line without the cause",
      code: code('Effect.catchCause(load, (_cause) => Effect.logWarning("load failed"));'),
      errors: [{ messageId: "handler" }],
    },
    {
      code: code("load.pipe(Effect.catchDefect(() => Effect.void));"),
      errors: [{ messageId: "handler" }],
    },
    {
      code: code("load.pipe(Effect.matchCause({ onSuccess: (a) => a, onFailure: () => 0 }));"),
      errors: [{ messageId: "handler" }],
    },
    {
      name: "ignoreCause when opted in",
      options: report,
      code: code("load.pipe(Effect.ignoreCause);"),
      errors: [
        {
          messageId: "ignored",
          suggestions: [
            { messageId: "log", output: code("load.pipe(Effect.ignoreCause({ log: true }));") },
          ],
        },
      ],
    },
    {
      name: "ignoreCause with logging switched off",
      options: report,
      code: code("load.pipe(Effect.ignoreCause({ log: false }));"),
      errors: [{ messageId: "ignored" }],
    },
  ],
});
