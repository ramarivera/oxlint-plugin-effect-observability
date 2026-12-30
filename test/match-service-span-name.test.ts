import { imports, rule, tester } from "./tester.ts";

const layer = (body: string, service = "Users") =>
  `${imports}const layer = Layer.succeed(${service}, { ${body} });`;
const fn = (method: string, name: string) => `${method}: Effect.fn(${name})(function* () {})`;
const strict = [{ compare: "service-and-method" }];

tester.run("match-service-span-name", rule("match-service-span-name"), {
  valid: [
    layer(fn("find", '"Users.find"')),
    { name: "another prefix", code: layer(fn("find", '"app.users.find"')) },
    { name: "another casing", code: layer(fn("findById", '"app.users.find_by_id"')) },
    { name: "a longer name", code: layer(fn("find", '"Users.findCached"')) },
    { name: "a shorter name", code: layer(fn("findById", '"Users.find"')) },
    { name: "a name the file can't resolve", code: layer(fn("find", "`${prefix}.load`")) },
    { name: "a method without a span", code: layer("find: (id) => repo.find(id)") },
    { name: "the exact name", options: strict, code: layer(fn("find", '"Users.find"')) },
    {
      name: "an accepted prefix",
      options: [{ compare: "service-and-method", prefixes: { Users: "app.users" } }],
      code: layer(fn("find", '"app.users.find"')),
    },
    {
      name: "one implementation behind two methods",
      code: `${imports}const load = Effect.fn("Users.find")(function* () {});
const layer = Layer.succeed(Users, { find: load, fetch: load });`,
    },
    {
      name: "a stub shared by several methods",
      code: `${imports}const refuse = Effect.fn("Users.disabled")(function* () {});
const layer = Layer.succeed(Users, { find: refuse, create: refuse });`,
    },
  ],
  invalid: [
    {
      name: "a name copied from the method above",
      code: layer(`${fn("find", '"Users.find"')}, ${fn("remove", '"Users.find"')}`),
      errors: [
        {
          messageId: "mismatch",
          data: { actual: "Users.find", owner: "Users.remove", expected: "Users.remove" },
          suggestions: [
            {
              messageId: "rename",
              output: layer(`${fn("find", '"Users.find"')}, ${fn("remove", '"Users.remove"')}`),
            },
          ],
        },
      ],
    },
    {
      name: "a name from another service, which isn't kept as a prefix",
      code: layer(fn("find", '"Orders.load"')),
      errors: [
        {
          messageId: "mismatch",
          suggestions: [{ messageId: "rename", output: layer(fn("find", '"Users.find"')) }],
        },
      ],
    },
    {
      name: "a project prefix, which is kept",
      code: layer(fn("find", '"app.users.load"')),
      errors: [
        {
          messageId: "mismatch",
          suggestions: [{ messageId: "rename", output: layer(fn("find", '"app.users.find"')) }],
        },
      ],
    },
    {
      name: "a shorter name that belongs to another method",
      code: layer(`${fn("list", '"Users.list"')}, ${fn("listFor", '"Users.list"')}`),
      errors: [
        {
          messageId: "mismatch",
          suggestions: [
            {
              messageId: "rename",
              output: layer(`${fn("list", '"Users.list"')}, ${fn("listFor", '"Users.listFor"')}`),
            },
          ],
        },
      ],
    },
    {
      name: "withSpan in the pipe, with the name in a const",
      code: `${imports}const NAME = "Users.create";
const layer = Layer.succeed(Users, { find: (id) => load(id).pipe(Effect.withSpan(NAME)) });`,
      errors: [{ messageId: "mismatch" }],
    },
    {
      name: "the wrong service in strict mode",
      options: strict,
      code: layer(fn("find", '"Orders.find"')),
      errors: [
        {
          messageId: "mismatch",
          suggestions: [{ messageId: "rename", output: layer(fn("find", '"Users.find"')) }],
        },
      ],
    },
  ],
});
