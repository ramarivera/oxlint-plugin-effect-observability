import { rule, tester } from "./tester.ts";

const code = (body: string) => `import { Effect, Layer, Logger } from "effect";
import * as NodeSdk from "@effect/opentelemetry/NodeSdk";
import * as OtlpTracer from "effect/observability/OtlpTracer";
import * as OtlpMetrics from "effect/observability/OtlpMetrics";
const telemetry = NodeSdk.layer(() => ({}));
${body}`;

tester.run("no-discarded-telemetry-layer", rule("no-discarded-telemetry-layer"), {
  valid: [
    code("const app = Layer.provideMerge(server, telemetry);"),
    code("const chosen = enabled ? telemetry : Layer.empty;"),
    {
      name: "a layer that isn't telemetry",
      code: code("database.pipe(Layer.flatMap(() => Layer.empty));"),
    },
    {
      name: "a mapping that keeps a layer",
      code: code("telemetry.pipe(Layer.flatMap((c) => Layer.succeedContext(c)));"),
    },
    {
      name: "metrics, which have no output to lose",
      code: code("OtlpMetrics.layer({}).pipe(Layer.flatMap(() => Layer.empty));"),
    },
    { name: "an ordinary startup effect", code: code('Layer.effectDiscard(Effect.log("up"));') },
  ],
  invalid: [
    {
      code: code("telemetry.pipe(Layer.flatMap(() => Layer.empty));"),
      errors: [{ messageId: "discarded" }],
    },
    {
      code: code("Layer.flatMap(OtlpTracer.layer({ url }), () => { return Layer.empty; });"),
      errors: [{ messageId: "discarded" }],
    },
    {
      code: code("Layer.effectDiscard(Layer.build(telemetry));"),
      errors: [{ messageId: "discarded" }],
    },
    {
      name: "a build at the start of a pipe",
      code: code("Layer.effectDiscard(Logger.layer([]).pipe(Layer.build, Effect.asVoid));"),
      errors: [{ messageId: "discarded" }],
    },
  ],
});
