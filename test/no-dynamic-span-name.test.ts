import { imports, rule, tester } from "./tester.ts";

tester.run("no-dynamic-span-name", rule("no-dynamic-span-name"), {
  valid: [
    `${imports}work.pipe(Effect.withSpan("Users.find", { attributes: { userId } }));`,
    {
      name: "a bounded operation name",
      code: `${imports}work.pipe(Effect.withSpan(\`rpc.\${method}\`));`,
    },
    {
      name: "a fixed value with a matching name",
      code: `${imports}const url = "users"; work.pipe(Effect.withSpan(\`load.\${url}\`));`,
    },
    {
      name: "an effect whose name matches, in data-first form",
      code: `${imports}Effect.withSpan(sessionId, "Session.id", { attributes: {} });`,
    },
    { name: "someone else's withSpan", code: "withSpan(`user.${userId}`);" },
  ],
  invalid: [
    {
      code: `${imports}work.pipe(Effect.withSpan(\`users.\${userId}\`));`,
      errors: [{ messageId: "unbounded", data: { api: "Effect.withSpan", value: "userId" } }],
    },
    {
      code: `${imports}const f = Effect.fn("get " + request.url)(function* () {});`,
      errors: [{ messageId: "unbounded", data: { api: "Effect.fn", value: "request.url" } }],
    },
    {
      name: "data-first, with a fresh value",
      code: `${imports}Effect.withSpan(work, \`job.\${Date.now()}\`);`,
      errors: [{ messageId: "unbounded" }],
    },
    {
      name: "layer spans",
      code: `${imports}Layer.span(\`boot.\${crypto.randomUUID()}\`);`,
      errors: [{ messageId: "unbounded" }],
    },
    {
      name: "any runtime value when opted in",
      options: [{ values: "any" }],
      code: `${imports}work.pipe(Effect.withSpan(\`rpc.\${method}\`));`,
      errors: [{ messageId: "any" }],
    },
  ],
});
