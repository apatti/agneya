import { isReasoningEffort, type ExecutionPolicy } from "../contracts/execution-policy.ts";

export function resolveCodexExecutionPolicy(policy: ExecutionPolicy) {
  const { reasoningEffort, maxOutputTokens, contextBudget, maxTurns, temperature } = policy;
  const unsupported = Object.entries({ maxOutputTokens, contextBudget, temperature })
    .filter(([, value]) => value !== undefined)
    .map(([name]) => name);
  if (unsupported.length) throw new Error(`Unsupported Codex execution settings: ${unsupported.join(", ")}.`);
  if (!isReasoningEffort(reasoningEffort)) throw new Error("Invalid Codex reasoningEffort.");
  if (reasoningEffort === "off") {
    throw new Error('Codex through Nexus Gateway cannot guarantee reasoningEffort "off". Choose an explicit effort such as "low".');
  }

  if (maxTurns !== undefined) {
    console.warn("Codex ignores executionPolicy.maxTurns: no tool-round limit will be enforced.");
  }

  return { effort: reasoningEffort };
}
