# @ramarivera/oxlint-plugin-effect-observability

Oxlint rules that keep spans, logs, telemetry layers and error causes intact in Effect 4 code.

They catch code that compiles and runs but leaves a hole in your traces: a service method whose
`Effect.fn` has no name and so starts no span, a span named after the method it was copied from, a
tracer layer mapped to `Layer.empty`, an error replaced without its cause.

## Install

```sh
pnpm add --save-dev oxlint @ramarivera/oxlint-plugin-effect-observability
```

Extend the preset in `.oxlintrc.json`:

```json
{
  "extends": ["./node_modules/@ramarivera/oxlint-plugin-effect-observability/recommended.json"]
}
```

It needs Node 24 or later and oxlint 1.98 or later. The tests run against oxlint 1.100 and
Effect 4.2.

## Configure

Every rule can be `"error"`, `"warn"` or `"off"`, and takes options as a second element:

```json
{
  "extends": ["./node_modules/@ramarivera/oxlint-plugin-effect-observability/recommended.json"],
  "rules": {
    "effect-observability/no-swallowed-cause": "warn",
    "effect-observability/no-dropped-error": ["error", { "only": ["src/server/**"] }],
    "effect-observability/no-run-outside-boundary": [
      "error",
      { "boundaries": ["src/main.ts", "src/http/**"] }
    ]
  }
}
```

All rules share two path options. Globs match the path relative to the directory oxlint runs in.

| Option   | Default    | Meaning                                                                                                                                                 |
| -------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `only`   | every file | Check only these files.                                                                                                                                 |
| `ignore` | test code  | Skip these files. The default is `**/*.{test,spec,testkit,bench}.*` and folders named `test`, `tests`, `testkit`, `__tests__`, `__mocks__`, `fixtures`. |

## Why an oxlint plugin

The [Effect language service](https://github.com/Effect-TS/tsgo) sees types, but its rules are
compiled into the binary from [one list](https://github.com/Effect-TS/tsgo/blob/main/internal/rules/rules.go).
Its options set severities and tune the built-in rules. Nothing loads a rule from outside.

Oxlint loads plugins written in JavaScript. They see the syntax tree, comments, tokens and scopes of
one file, and can offer fixes. They
[don't get types](https://oxc.rs/docs/guide/usage/linter/js-plugins.html#api-support), and they
can't look into other files. So this plugin has only rules that one file's syntax and imports can
settle, and leaves the rest to the language service.

## Use the language service too

These patterns are already covered by `@effect/tsgo` 0.80, so this plugin doesn't repeat them. The
first two are off or need a setting:

| Pattern                                           | Turn on                                                                                                                              |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `console.*` instead of Effect logging             | `effecttsgo/global-console`, `effecttsgo/global-console-in-effect`                                                                   |
| A function that returns `Effect.gen` with no span | `effecttsgo/effect-fn-opportunity`, with `"effectFn": ["span", "inferred-span", "suggested-span"]` in the language service's options |
| `Effect.run*` inside another Effect               | `effecttsgo/run-effect-inside-effect`                                                                                                |
| Catching everything, then branching on `_tag`     | `effecttsgo/catch-all-tag-dispatch-to-catch-tag`                                                                                     |
| `Effect.catch` that only fails with another error | `effecttsgo/catch-all-to-map-error`                                                                                                  |
| `try` and `tryPromise` without a `catch`          | `effecttsgo/effect-try-without-catch`                                                                                                |

## Rules

| Rule                                                            | Recommended | Fix        |
| --------------------------------------------------------------- | ----------- | ---------- |
| [`require-service-span`](#require-service-span)                 | yes         | fix        |
| [`match-service-span-name`](#match-service-span-name)           | yes         | suggestion |
| [`no-dynamic-span-name`](#no-dynamic-span-name)                 | yes         |            |
| [`no-sensitive-telemetry`](#no-sensitive-telemetry)             | yes         |            |
| [`no-discarded-telemetry-layer`](#no-discarded-telemetry-layer) | yes         |            |
| [`no-dropped-error`](#no-dropped-error)                         | yes         |            |
| [`no-swallowed-cause`](#no-swallowed-cause)                     | yes         | suggestion |
| [`no-run-outside-boundary`](#no-run-outside-boundary)           | no          |            |

`oxlint --fix` applies fixes. Suggestions need `--fix-suggestions`, because renaming a span changes
what your dashboards see.

A service method is a property of the object given to `Layer.effect`, `Layer.succeed` or
`Layer.sync`, or returned from the `make` option of a `Context.Service` class. The rules follow
`const` aliases, `Service.of(...)` and factories inside the file.

### require-service-span

A public service method made with an unnamed `Effect.fn`, or a public `Effect.gen` value with no
span. `Effect.fn` starts a span only when it has a name.

```ts
// Bad
const find = Effect.fn(function* (id: UserId) {
  return yield* load(id);
});
return Users.of({ find });

// Good
const find = Effect.fn("Users.find")(function* (id: UserId) {
  return yield* load(id);
});
return Users.of({ find });
```

`Effect.fnUntraced` says in its name that there is no span, so it passes. Set
`{ "untraced": "report" }` to report it too.

### match-service-span-name

A span that never mentions the method it covers, or that has the name of another method of the same
service. By default prefixes and casing don't matter, so `app.users.find_by_id` fits
`Users.findById`.

```ts
// Bad
return Users.of({
  find: Effect.fn("Users.find")(function* () {}),
  remove: Effect.fn("Users.find")(function* () {}),
});

// Good
return Users.of({
  find: Effect.fn("Users.find")(function* () {}),
  remove: Effect.fn("Users.remove")(function* () {}),
});
```

| Option     | Default    | Meaning                                                                                                                |
| ---------- | ---------- | ---------------------------------------------------------------------------------------------------------------------- |
| `compare`  | `"method"` | `"service-and-method"` requires exactly `Service.method`.                                                              |
| `prefixes` | `{}`       | With `"service-and-method"`, the prefix to expect for a service instead of its class name: `{ "Users": "app.users" }`. |

### no-dynamic-span-name

A span name built from a value that differs per request. Each value becomes its own operation in the
trace backend.

```ts
// Bad
Effect.withSpan(`Users.find.${userId}`);

// Good
Effect.withSpan("Users.find", { attributes: { userId } });
```

The rule reports `Date.now()`, `crypto.randomUUID()` and similar calls, and values whose name ends in
one of `names`. A name like `` `rpc.${method}` `` often comes from a short fixed list, and the
syntax can't tell, so it passes. Set `{ "values": "any" }` to allow only fixed names.

### no-sensitive-telemetry

Prompts, tokens and passwords in span attributes, log annotations or log data, and whole objects as
one span attribute.

```ts
// Bad
yield * Effect.annotateCurrentSpan({ prompt, input: JSON.stringify(input) });

// Good
yield * Effect.annotateCurrentSpan({ "prompt.length": prompt.length, "input.id": input.id });
```

It goes by whole names, such as `password` or `accessToken`, so a flag called `clearToken` passes.
Replace the list with `{ "names": ["password", "diagnosis"] }`. Values the file wraps in `Redacted`
pass. A `Redacted` value from another file looks like a plain one here, so rename it or disable the
line.

### no-discarded-telemetry-layer

A tracer or logger layer that is built, then thrown away. The program runs, and no span or log
reaches the exporter.

```ts
// Bad
const TelemetryLive = NodeSdk.layer(config).pipe(Layer.flatMap(() => Layer.empty));

// Good
const TelemetryLive = NodeSdk.layer(config);
```

### no-dropped-error

A handler that replaces an error without reading it, in `mapError`, `mapBoth`, `catch`,
`catchCause`, `try` or `tryPromise`.

```ts
// Bad
load(id).pipe(Effect.mapError(() => new LoadError({ id })));

// Good
load(id).pipe(Effect.mapError((cause) => new LoadError({ id, cause })));
```

It passes when an earlier step may have recorded the error, such as `Effect.tapError` or a span that
has ended, and when there was nothing to keep, such as after `Effect.fromOption`.

### no-swallowed-cause

A `catchCause`, `catchDefect` or `matchCause` handler that never reads the cause. A crash then looks
the same as an expected failure.

```ts
// Bad
refresh.pipe(Effect.catchCause(() => Effect.succeed(stale)));

// Good
refresh.pipe(
  Effect.catchCause((cause) => Effect.logWarning("Refresh failed", cause).pipe(Effect.as(stale))),
);
```

`Effect.ignoreCause` passes, because its name says what it does. Set `{ "ignoreCause": "report" }`
to require `{ log: true }`.

### no-run-outside-boundary

`Effect.runPromise`, `runSync`, `runFork` and the other run functions, `ManagedRuntime.make`, and
runs on a runtime made in the same file, anywhere except the files you list. Each run starts a new
root fiber without the caller's span or services.

```ts
// Bad, in src/users.ts
export const findUser = (id: UserId) => Effect.runPromise(load(id));

// Good, in src/users.ts. src/main.ts runs it.
export const findUser = (id: UserId) => load(id);
```

The rule isn't in the preset because only you know your boundaries. `boundaries` is required once
you pass options. `Effect.runForkWith(context)` and the other `With` variants pass, since they carry
the caller's context.

## What it can't catch

These need types or a view across files:

- a span attribute that holds a whole object through a variable: `{ user }`
- a service method that returns `repo.find(id)`, where nothing says whether that has a span
- a service whose implementation is imported from another file
- a broad `Effect.catch` where `catchTags` would fit, which depends on the error type
- a runtime created in one file and run in another

## Findings on real code

Measured on four production codebases, 14,151 files in all, one of them large. The three
small ones had 11 findings between them. A full run on the large one, 11,964 files, took about seven
seconds on a laptop.

| Rule                           | Findings |
| ------------------------------ | -------- |
| `no-dropped-error`             | 311      |
| `no-run-outside-boundary`      | 121      |
| `no-swallowed-cause`           | 53       |
| `require-service-span`         | 37       |
| `match-service-span-name`      | 22       |
| `no-dynamic-span-name`         | 0        |
| `no-sensitive-telemetry`       | 0        |
| `no-discarded-telemetry-layer` | 0        |

`no-run-outside-boundary` ran with a guessed list of boundaries, so its count says how often code
runs Effects, not how often that is wrong. The last three rules found nothing there, so only the test cases show them firing.

## Develop

```sh
pnpm install
pnpm check
```

`pnpm check` runs the formatter, oxlint, the type checker, the build and the tests. `mise tasks`
lists the same steps for mise. `test/effect-runtime.test.ts` checks the runtime behavior the rules
rely on against the installed Effect version.

## License

MIT. See [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) for the work `no-dropped-error` builds on.
