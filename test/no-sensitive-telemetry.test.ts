import { imports, rule, tester } from "./tester.ts";

const code = (body: string) => `${imports}${body}`;

tester.run("no-sensitive-telemetry", rule("no-sensitive-telemetry"), {
  valid: [
    code('Effect.annotateCurrentSpan("userId", userId);'),
    code('Effect.annotateCurrentSpan("prompt.length", prompt.length);'),
    code("Effect.annotateCurrentSpan({ hasToken: token !== undefined, inputTokens });"),
    { name: "a flag that ends in token", code: code("Effect.annotateLogs({ clearToken });") },
    { name: "a hash", code: code('Effect.annotateLogs("token", hash(token));') },
    { name: "a message that mentions one", code: code('Effect.log("Missing password");') },
    {
      name: "a value this file wraps in Redacted",
      code: code('const apiKey = Redacted.make(raw); Effect.log("loaded", { apiKey });'),
    },
    {
      name: "a redacted config field",
      code: code(
        'const settings = Config.all({ apiKey: Config.Redacted("KEY") }); Effect.log("loaded", { apiKey });',
      ),
    },
    { name: "nested log data", code: code('Effect.log("done", { user: { id } });') },
    { name: "someone else's log", code: 'logger.log("x", { password });' },
  ],
  invalid: [
    {
      code: code('Effect.annotateCurrentSpan("ai.prompt", prompt);'),
      errors: [{ messageId: "sensitive", data: { name: "prompt" } }],
    },
    {
      code: code(
        'work.pipe(Effect.withSpan("Auth.login", { attributes: { key: input.password } }));',
      ),
      errors: [{ messageId: "sensitive", data: { name: "password" } }],
    },
    {
      name: "options built from the arguments of Effect.fn",
      code: code('Effect.fn("Auth.login", { attributes: { t: accessToken } })(function* () {});'),
      errors: [{ messageId: "sensitive" }],
    },
    {
      name: "text around the secret",
      code: code("Effect.logInfo(`token=${token}`);"),
      errors: [{ messageId: "sensitive" }],
    },
    {
      name: "data-first annotations",
      code: code('Effect.annotateLogs(work, { header: request.headers.authorization ?? "none" });'),
      errors: [{ messageId: "sensitive" }],
    },
    {
      name: "an unwrapped secret, whatever it is called",
      code: code('Effect.annotateCurrentSpan("k", Redacted.value(value));'),
      errors: [{ messageId: "unwrapped" }],
    },
    {
      name: "a whole object as text",
      code: code('Effect.annotateCurrentSpan("input", JSON.stringify(input));'),
      errors: [{ messageId: "object" }],
    },
    {
      name: "a nested object",
      code: code("Effect.annotateSpans(work, { user: { id, email } });"),
      errors: [{ messageId: "object" }],
    },
    {
      name: "a project's own names",
      options: [{ names: ["diagnosis"] }],
      code: code("Effect.annotateLogs({ prompt, note: patient.diagnosis });"),
      errors: [{ messageId: "sensitive", data: { name: "diagnosis" } }],
    },
  ],
});
