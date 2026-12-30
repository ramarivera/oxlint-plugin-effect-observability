import type { ESTree } from "@oxlint/plugins";

import { effectMember, propertyName, some, staticString, unwrap, type Node } from "../ast.ts";
import { sameWords } from "../names.ts";
import { defineRule } from "../rule.ts";
import { spanCall } from "../spans.ts";

const ANNOTATIONS = new Set(["annotateCurrentSpan", "annotateSpans"]);
const LOG_ANNOTATIONS = new Set(["annotateLogs", "annotateLogsScoped"]);
const LOGS = new Set([
  "log",
  "logDebug",
  "logError",
  "logFatal",
  "logInfo",
  "logTrace",
  "logWarning",
]);

interface Options {
  /** Whole names to treat as sensitive. `clearToken` could be a flag, so it never matches `token`. */
  readonly names: ReadonlyArray<string>;
}

const isStringify = (node: Node) =>
  node.type === "CallExpression" &&
  node.callee.type === "MemberExpression" &&
  node.callee.object.type === "Identifier" &&
  node.callee.object.name === "JSON" &&
  propertyName(node.callee) === "stringify";

const checkRecord = (record: ESTree.ObjectExpression, check: (node: Node) => void) => {
  for (const property of record.properties) {
    if (property.type === "Property") check(property.value);
  }
};

export default defineRule<Options>({
  type: "problem",
  description: "Disallow secrets, prompts and serialized objects in span attributes and logs.",
  messages: {
    sensitive:
      "`{{name}}` ends up in telemetry in plain text. Record something that identifies it without revealing it, such as an ID, a length or a boolean, or keep it wrapped with `Redacted.make`.",
    unwrapped:
      "`Redacted.value` puts the secret in telemetry in plain text. Pass the `Redacted` value itself, which prints as `<redacted>`.",
    object:
      "This records a whole object as one span attribute, including fields nobody reviewed. Add one attribute per field you need.",
  },
  defaults: {
    names: [
      "access token",
      "api key",
      "authorization",
      "authorization header",
      "auth token",
      "bearer token",
      "client secret",
      "cookie",
      "credentials",
      "id token",
      "jwt",
      "passphrase",
      "password",
      "private key",
      "prompt",
      "refresh token",
      "secret",
      "session token",
      "system prompt",
      "token",
      "user prompt",
    ],
  },
  schema: {
    names: {
      type: "array",
      items: { type: "string" },
      description: "Sensitive names in lower-case words, such as `api key`. Replaces the default.",
    },
  },
  create(context, options) {
    const { sourceCode } = context;
    const isSensitive = (name: string) =>
      options.names.some((sensitive) => sameWords(name, sensitive));

    /** Names this file wraps in `Redacted`, which are safe to print. */
    let redacted: ReadonlySet<string> | undefined;
    const redactedNames = () => {
      if (redacted !== undefined) return redacted;
      const names = new Set<string>();
      const makesRedacted = (node: Node) =>
        some(
          sourceCode,
          node,
          (inner) =>
            inner.type === "MemberExpression" &&
            (effectMember(sourceCode, inner, "Config") === "Redacted" ||
              effectMember(sourceCode, inner, "Config") === "redacted" ||
              effectMember(sourceCode, inner, "Schema") === "Redacted" ||
              effectMember(sourceCode, inner, "Redacted") === "make"),
        );
      some(sourceCode, sourceCode.ast, (node) => {
        if (node.type === "Property" && makesRedacted(node.value)) {
          names.add(propertyName(node) ?? "");
        }
        if (node.type === "VariableDeclarator" && node.id.type === "Identifier") {
          if (node.init !== null && makesRedacted(node.init)) names.add(node.id.name);
        }
        return false;
      });
      redacted = names;
      return names;
    };

    /** Finds a sensitive value that would be printed as it is. */
    const checkValue = (raw: Node): void => {
      const node = unwrap(raw);
      switch (node.type) {
        case "Identifier":
        case "MemberExpression": {
          const name = node.type === "Identifier" ? node.name : propertyName(node);
          if (name !== undefined && isSensitive(name) && !redactedNames().has(name)) {
            context.report({ node, messageId: "sensitive", data: { name } });
          }
          return;
        }
        case "TemplateLiteral":
          for (const expression of node.expressions) checkValue(expression);
          return;
        case "BinaryExpression":
          if (node.operator !== "+") return;
          checkValue(node.left);
          checkValue(node.right);
          return;
        case "LogicalExpression":
          if (node.operator !== "&&") checkValue(node.left);
          checkValue(node.right);
          return;
        case "ConditionalExpression":
          checkValue(node.consequent);
          checkValue(node.alternate);
          return;
        case "CallExpression": {
          if (effectMember(sourceCode, node.callee, "Redacted") === "value") {
            context.report({ node, messageId: "unwrapped" });
            return;
          }
          const callee = unwrap(node.callee);
          const [first] = node.arguments;
          if (callee.type === "Identifier" && callee.name === "String" && first !== undefined) {
            checkValue(first);
          }
          return;
        }
      }
    };

    const checkSpanValue = (raw: Node) => {
      const node = unwrap(raw);
      if (isStringify(node) || node.type === "ObjectExpression") {
        context.report({ node, messageId: "object" });
      } else {
        checkValue(node);
      }
    };

    /** `(key, value)` or `(record)`, with the effect in front in the data-first form. */
    const checkAnnotation = (args: ReadonlyArray<Node>, check: (node: Node) => void) => {
      const last = args.at(-1);
      if (last === undefined) return;
      const record = unwrap(last);
      const key = args.at(-2);
      if (key !== undefined && staticString(sourceCode, key) !== undefined) check(last);
      else if (record.type === "ObjectExpression") checkRecord(record, check);
    };

    const checkSpanOptions = (raw: Node | undefined) => {
      let record = raw && unwrap(raw);
      if (record?.type === "ArrowFunctionExpression") record = unwrap(record.body);
      if (record?.type !== "ObjectExpression") return;
      for (const property of record.properties) {
        if (property.type !== "Property" || propertyName(property) !== "attributes") continue;
        const attributes = unwrap(property.value);
        if (attributes.type === "ObjectExpression") checkRecord(attributes, checkSpanValue);
      }
    };

    return {
      CallExpression(node) {
        const span = spanCall(sourceCode, node);
        if (span !== undefined) checkSpanOptions(span.options);
        const member = effectMember(sourceCode, node.callee);
        if (member === undefined) return;
        if (ANNOTATIONS.has(member)) checkAnnotation(node.arguments, checkSpanValue);
        else if (LOG_ANNOTATIONS.has(member)) checkAnnotation(node.arguments, checkValue);
        else if (LOGS.has(member)) {
          for (const argument of node.arguments) {
            const value = unwrap(argument);
            if (value.type === "ObjectExpression") checkRecord(value, checkValue);
            else checkValue(value);
          }
        }
      },
    };
  },
});
