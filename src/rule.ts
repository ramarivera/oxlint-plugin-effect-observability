import type { Context, Rule, RuleMeta, Visitor } from "@oxlint/plugins";
import * as path from "node:path";

/** Options every rule takes. Globs match the path relative to the directory oxlint runs in. */
export interface PathOptions {
  /** Check only these files. An empty list means every file. */
  readonly only: ReadonlyArray<string>;
  /** Skip these files. Setting it replaces the default, which is test code. */
  readonly ignore: ReadonlyArray<string>;
}

export const TEST_FILES: ReadonlyArray<string> = [
  "**/*.{test,spec,testkit,bench}.*",
  "**/{test,tests,testkit,__tests__,__mocks__,fixtures}/**",
];

const pathList = (description: string) => ({
  type: "array" as const,
  items: { type: "string" as const },
  description,
});

export function matchesAny(context: Context, globs: ReadonlyArray<string>): boolean {
  const relative = path.relative(context.cwd, context.filename);
  // `**` doesn't cross `..`, so a file outside the directory is matched by its full path.
  const outside = relative.startsWith("..") || path.isAbsolute(relative);
  const file = (outside ? context.filename : relative).split(path.sep).join("/");
  return globs.some((glob) => path.posix.matchesGlob(file, glob));
}

interface Definition<Options extends object> {
  readonly type: "problem" | "suggestion";
  readonly description: string;
  readonly messages: Record<string, string>;
  readonly fixable?: boolean;
  readonly hasSuggestions?: boolean;
  readonly defaults: Options;
  /** JSON schema of the rule's own options, without the shared path options. */
  readonly schema?: Record<string, object>;
  /** Options without a sensible default. */
  readonly required?: ReadonlyArray<string>;
  readonly create: (context: Context, options: Options & PathOptions) => Visitor;
}

export function defineRule<Options extends object>(definition: Definition<Options>): Rule {
  const defaults = { only: [], ignore: TEST_FILES, ...definition.defaults };
  const meta: RuleMeta = {
    type: definition.type,
    docs: { description: definition.description },
    messages: definition.messages,
    ...(definition.fixable ? { fixable: "code" } : {}),
    ...(definition.hasSuggestions ? { hasSuggestions: true } : {}),
    schema: [
      {
        type: "object",
        additionalProperties: false,
        ...(definition.required ? { required: [...definition.required] } : {}),
        properties: {
          only: pathList("Check only files that match these globs."),
          ignore: pathList("Skip files that match these globs. Replaces the default test globs."),
          ...definition.schema,
        },
      },
    ],
  };
  return {
    meta,
    create(context) {
      const given = context.options[0];
      const options: Options & PathOptions = Object.assign({}, defaults, given);
      if (options.only.length > 0 && !matchesAny(context, options.only)) return {};
      if (matchesAny(context, options.ignore)) return {};
      return definition.create(context, options);
    },
  };
}
