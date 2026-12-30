import { Effect, Layer, Tracer } from "effect";
import { expect, it } from "vitest";

/** The runtime behavior the rules rely on, checked against the installed Effect version. */
function recorder() {
  const names: Array<string> = [];
  const tracer = Tracer.make({
    span(options) {
      names.push(options.name);
      return new Tracer.NativeSpan(options);
    },
  });
  return { names, layer: Layer.succeed(Tracer.Tracer, tracer) };
}

it("Effect.fn starts a span only when it has a name", () => {
  const { names, layer } = recorder();
  const unnamed = Effect.fn(function* () {
    yield* Effect.void;
  });
  const named = Effect.fn("Users.find")(function* () {
    yield* Effect.void;
  });
  Effect.runSync(Effect.andThen(unnamed(), named()).pipe(Effect.provide(layer)));
  expect(names).toEqual(["Users.find"]);
});

it("a tracer layer mapped to Layer.empty records nothing", () => {
  const { names, layer } = recorder();
  const program = Effect.void.pipe(Effect.withSpan("lost"));
  Effect.runSync(program.pipe(Effect.provide(Layer.flatMap(layer, () => Layer.empty))));
  Effect.runSync(program.pipe(Effect.provide(Layer.effectDiscard(Layer.build(layer)))));
  expect(names).toEqual([]);
});
