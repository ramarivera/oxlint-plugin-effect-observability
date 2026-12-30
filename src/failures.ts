import type { SourceCode } from "@oxlint/plugins";

import {
  effectMember,
  effectReference,
  parameterReads,
  pipeline,
  previousStep,
  unwrap,
  type FunctionNode,
  type Node,
} from "./ast.ts";

/** Whether the handler has no parameter for the failure, or has one and never reads it. */
export const ignoresFailure = (sourceCode: SourceCode, handler: FunctionNode): boolean =>
  parameterReads(sourceCode, handler)?.length === 0;

/** Operators that hand the full exit to a callback before the failure goes any further. */
const SEES_FAILURE = ["onError", "onErrorIf", "onExit", "onExitIf", "onExitPrimitive"];

/**
 * Whether an earlier step in the same pipe may already have recorded the failure: an operator in
 * `names`, one that sees the exit, or a step from the project's own code, which could do anything.
 */
export function mayBeRecorded(
  sourceCode: SourceCode,
  step: Node,
  names: ReadonlySet<string>,
): boolean {
  const records = (raw: Node): boolean => {
    const node = unwrap(raw);
    const reference = effectReference(
      sourceCode,
      node.type === "CallExpression" ? node.callee : node,
    );
    if (reference === undefined) return true;
    if (reference.module !== "Effect") return false;
    return names.has(reference.member) || SEES_FAILURE.includes(reference.member);
  };
  /** The start of a pipe is the effect itself, so only a known recorder counts there. */
  const startRecords = (raw: Node): boolean => {
    const piped = pipeline(sourceCode, raw);
    if (piped !== undefined) return piped.steps.some(records) || startRecords(piped.value);
    const node = unwrap(raw);
    const callee = node.type === "CallExpression" ? node.callee : node;
    return names.has(effectMember(sourceCode, callee) ?? "");
  };

  let current = previousStep(sourceCode, step);
  while (current !== undefined) {
    const earlier = previousStep(sourceCode, current);
    if (earlier === undefined) return startRecords(current);
    if (records(current)) return true;
    current = earlier;
  }
  const [self] = step.type === "CallExpression" ? step.arguments : [];
  const dataFirst = step.type === "CallExpression" && step.arguments.length > 1;
  return dataFirst && self !== undefined && startRecords(self);
}
