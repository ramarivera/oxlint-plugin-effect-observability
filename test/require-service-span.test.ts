import { imports, rule, tester } from "./tester.ts";

const service = 'class Users extends Context.Service<Users, Shape>()("Users") {}\n';
const layer = (body: string) =>
  `${imports}${service}const make = Effect.gen(function* () {\n${body}\n});\nconst layer = Layer.effect(Users, make);`;

tester.run("require-service-span", rule("require-service-span"), {
  valid: [
    layer('const find = Effect.fn("Users.find")(function* () {}); return { find };'),
    layer('return Users.of({ find: Effect.fn("Users.find")(function* () {}) });'),
    {
      name: "an unnamed Effect.fn that adds its own span",
      code: layer('return { find: Effect.fn(function* () {}, Effect.withSpan("Users.find")) };'),
    },
    {
      name: "fnUntraced is a stated choice",
      code: layer("return { find: Effect.fnUntraced(function* () {}) };"),
    },
    {
      name: "a generator with a span in its pipe",
      code: layer(
        'return { find: (id) => Effect.gen(function* () { yield* a; yield* b; }).pipe(Effect.withSpan("Users.find")) };',
      ),
    },
    {
      name: "a pipe step from the project could add the span",
      code: layer(
        "return { all: Effect.gen(function* () { yield* a; yield* b; }).pipe(traced('all')) };",
      ),
    },
    {
      name: "a body that only forwards to another effect",
      code: layer('return { all: Effect.gen(function* () { return yield* load("all"); }) };'),
    },
    {
      name: "a function that returns a generator, which the language service reports",
      code: layer("return { find: (id) => Effect.gen(function* () { yield* a; yield* b; }) };"),
    },
    {
      name: "plain functions, whose result needs types to know",
      code: layer("return { find: (id) => repo.find(id), size: 3 };"),
    },
    {
      name: "a private helper that the service doesn't publish",
      code: layer("const helper = Effect.fn(function* () {}); return { size: 3 };"),
    },
    {
      name: "a local object called Effect",
      code: "const Effect = { fn: (f) => f }; const Layer = { succeed: () => 1 }; Layer.succeed(Users, { find: Effect.fn(function* () {}) });",
    },
    {
      name: "test files",
      filename: "src/users.test.ts",
      code: layer("return { find: Effect.fn(function* () {}) };"),
    },
    {
      name: "a file outside `only`",
      filename: "scripts/users.ts",
      options: [{ only: ["src/**"] }],
      code: layer("return { find: Effect.fn(function* () {}) };"),
    },
  ],
  invalid: [
    {
      name: "an unnamed Effect.fn behind a const",
      code: layer("const find = Effect.fn(function* (id) {}); return { find };"),
      output: layer('const find = Effect.fn("Users.find")(function* (id) {}); return { find };'),
      errors: [{ messageId: "unnamed", data: { name: "Users.find" } }],
    },
    {
      name: "an unnamed Effect.fn in the make option",
      code: `${imports}class Users extends Context.Service<Users>()("Users", {
  make: Effect.gen(function* () { return { find: Effect.fn(function* () {}) }; }),
}) { static readonly layer = Layer.effect(this, this.make); }`,
      output: `${imports}class Users extends Context.Service<Users>()("Users", {
  make: Effect.gen(function* () { return { find: Effect.fn("Users.find")(function* () {}) }; }),
}) { static readonly layer = Layer.effect(this, this.make); }`,
      errors: [{ messageId: "unnamed" }],
    },
    {
      name: "options without a name get no fix",
      code: layer("return { find: Effect.fn({ captureStackTrace: false })(function* () {}) };"),
      errors: [{ messageId: "unnamed" }],
    },
    {
      name: "the curried layer form and namespace imports",
      code: `import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Users from "./Users.ts";
export const layer = Layer.succeed(Users.Users)({ find: Effect.fn(function* () {}) });`,
      output: `import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Users from "./Users.ts";
export const layer = Layer.succeed(Users.Users)({ find: Effect.fn("Users.find")(function* () {}) });`,
      errors: [{ messageId: "unnamed", data: { name: "Users.find" } }],
    },
    {
      name: "a bare generator as a value",
      code: layer(
        "return { all: Effect.gen(function* () { yield* a; yield* b; }).pipe(Effect.orDie) };",
      ),
      errors: [{ messageId: "value", data: { name: "Users.all" } }],
    },
    {
      name: "fnUntraced when opted in",
      options: [{ untraced: "report" }],
      code: layer("return { find: Effect.fnUntraced(function* () {}) };"),
      errors: [{ messageId: "untraced" }],
    },
    {
      name: "a factory that takes options",
      code: `${imports}${service}const make = (url) => Effect.gen(function* () { return { find: Effect.fn(function* () {}) }; });
const layer = Layer.effect(Users, make("x"));`,
      output: `${imports}${service}const make = (url) => Effect.gen(function* () { return { find: Effect.fn("Users.find")(function* () {}) }; });
const layer = Layer.effect(Users, make("x"));`,
      errors: [{ messageId: "unnamed" }],
    },
  ],
});
