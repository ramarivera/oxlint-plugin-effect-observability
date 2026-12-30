import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import plugin from "../src/index.ts";
import recommended from "../recommended.json" with { type: "json" };

const root = path.resolve(import.meta.dirname, "..");
const source = `import { Context, Effect, Layer } from "effect";
class Users extends Context.Service<Users, { find: () => Effect.Effect<void> }>()("Users") {}
export const layer = Layer.succeed(Users, { find: Effect.fn(function* () {}) });
export const run = () => Effect.runPromise(Effect.void);
`;

/** Runs the real oxlint binary on the compiled package, the way a project would. */
describe("the built package in oxlint", () => {
  let project = "";

  beforeAll(() => {
    if (!fs.existsSync(path.join(root, "dist/index.js"))) throw new Error("Run `pnpm build` first");
    project = fs.mkdtempSync(path.join(os.tmpdir(), "effect-observability-"));
    fs.mkdirSync(path.join(project, "node_modules"));
    fs.symlinkSync(root, path.join(project, "node_modules", plugin.meta?.name ?? ""), "junction");
  });
  afterAll(() => fs.rmSync(project, { recursive: true, force: true }));

  const lint = (config: object, ...flags: Array<string>) => {
    fs.writeFileSync(path.join(project, "users.ts"), source);
    fs.writeFileSync(path.join(project, ".oxlintrc.json"), JSON.stringify(config));
    const result = spawnSync(
      process.execPath,
      [path.join(root, "node_modules/oxlint/bin/oxlint"), "-f", "unix", ...flags, "users.ts"],
      { cwd: project, encoding: "utf8" },
    );
    return { status: result.status, output: result.stdout + result.stderr };
  };
  const preset = "./node_modules/effect-observability/recommended.json";

  it("loads the recommended preset and reports a finding", () => {
    const { status, output } = lint({ extends: [preset] });
    expect(output).toContain("effect-observability(require-service-span)");
    expect(output).not.toContain("no-run-outside-boundary");
    expect(status).toBe(1);
  });

  it("applies the fix", () => {
    const { status } = lint({ extends: [preset] }, "--fix");
    expect(status).toBe(0);
    expect(fs.readFileSync(path.join(project, "users.ts"), "utf8")).toContain(
      'Effect.fn("Users.find")(function* () {})',
    );
  });

  it("turns one rule off and another on with options", () => {
    const { output } = lint({
      extends: [preset],
      rules: {
        "effect-observability/require-service-span": "off",
        "effect-observability/no-run-outside-boundary": ["error", { boundaries: ["src/main.ts"] }],
      },
    });
    expect(output).toContain("effect-observability(no-run-outside-boundary)");
    expect(output).not.toContain("require-service-span");
  });

  it("rejects an unknown option", () => {
    const { status, output } = lint({
      extends: [preset],
      rules: { "effect-observability/no-dropped-error": ["error", { skip: [] }] },
    });
    expect(output).toContain("Options validation failed");
    expect(status).not.toBe(0);
  });
});

it("recommends every rule except the one that needs a list of boundaries", () => {
  const all = Object.keys(plugin.rules).map((name) => `effect-observability/${name}`);
  expect(Object.keys(recommended.rules).toSorted()).toEqual(
    all.filter((name) => !name.endsWith("no-run-outside-boundary")).toSorted(),
  );
});
