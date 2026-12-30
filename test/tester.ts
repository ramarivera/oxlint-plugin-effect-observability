import type { Rule } from "@oxlint/plugins";
import { RuleTester } from "oxlint/plugins-dev";
import { describe, it } from "vitest";

import plugin from "../src/index.ts";

RuleTester.describe = describe;
RuleTester.it = it;

export const tester = new RuleTester({
  languageOptions: { sourceType: "module", parserOptions: { lang: "ts" } },
});

export function rule(name: string): Rule {
  const found = plugin.rules[name];
  if (found === undefined) throw new Error(`No rule is called ${name}`);
  return found;
}

export const imports =
  'import { Cause, Config, Context, Effect, Layer, Option, Redacted } from "effect";\n';
