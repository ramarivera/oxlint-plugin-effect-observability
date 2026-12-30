import { imports, rule, tester } from "./tester.ts";

const code = (body: string) => `${imports}${body}`;

tester.run("no-dropped-error", rule("no-dropped-error"), {
  valid: [
    code("load.pipe(Effect.mapError((cause) => new LoadError({ cause })));"),
    code(
      "Effect.tryPromise({ try: () => fetch(url), catch: (cause) => new HttpError({ cause }) });",
    ),
    {
      name: "recorded first",
      code: code("load.pipe(Effect.tapError(report), Effect.mapError(() => new LoadError()));"),
    },
    {
      name: "recorded by a span that has already ended",
      code: code('load.pipe(Effect.withSpan("load"), Effect.mapError(() => new LoadError()));'),
    },
    {
      name: "recorded by an earlier step of Effect.fn",
      code: code(
        'Effect.fn("a.b")(function* () {}, Effect.tapCause(report), Effect.mapError(() => new LoadError()));',
      ),
    },
    {
      name: "an absent value, which has no error to keep",
      code: code("Effect.fromOption(user).pipe(Effect.mapError(() => new NotFound()));"),
    },
    {
      name: "the same in data-first form",
      code: code("Effect.mapError(Effect.fromOption(user), () => new NotFound());"),
    },
    {
      name: "a project step that could have recorded it",
      code: code("load.pipe(reported, Effect.mapError(() => new LoadError()));"),
    },
    {
      name: "one known tag",
      code: code('load.pipe(Effect.catchTag("NoRow", () => Effect.fail(new NotFound())));'),
    },
    { name: "a recovery", code: code("load.pipe(Effect.catch(() => Effect.succeed(fallback)));") },
    {
      name: "a handler that isn't visible",
      code: code("load.pipe(Effect.mapError(toLoadError));"),
    },
    {
      name: "a destructured error",
      code: code("load.pipe(Effect.mapError(({ message }) => new LoadError({ message })));"),
    },
  ],
  invalid: [
    {
      code: code('load.pipe(Effect.mapError(() => new LoadError({ message: "failed" })));'),
      errors: [{ messageId: "dropped", data: { api: "Effect.mapError" } }],
    },
    {
      name: "a parameter nobody reads",
      code: code("load.pipe(Effect.mapError((_error) => new LoadError()));"),
      errors: [{ messageId: "dropped" }],
    },
    {
      code: code("Effect.tryPromise({ try: () => fetch(url), catch: () => new HttpError() });"),
      errors: [{ messageId: "dropped", data: { api: "Effect.tryPromise" } }],
    },
    {
      code: code("load.pipe(Effect.catch(() => Effect.fail(new LoadError())));"),
      errors: [{ messageId: "dropped" }],
    },
    {
      code: code(
        "load.pipe(Effect.catchCause(() => Effect.gen(function* () { return yield* new LoadError(); })));",
      ),
      errors: [{ messageId: "dropped" }],
    },
    {
      code: code(
        "load.pipe(Effect.mapBoth({ onSuccess: (a) => a, onFailure: () => new LoadError() }));",
      ),
      errors: [{ messageId: "dropped" }],
    },
  ],
});
