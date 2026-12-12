import { isReasoningEffort, type ExecutionPolicy } from "../contracts/execution-policy.ts";

export function resolveCodexExecutionPolicy(policy: ExecutionPolicy) {
  const { reasoningEffort, maxOutputTokens, contextBudget, maxTurns, temperature } = policy;
  const unsupported = Object.entries({ maxOutputTokens, contextBudget, maxTurns, temperature })
    .filter(([, value]) => value !== undefined)
    .map(([name]) => name);
  if (!isReasoningEffort(reasoningEffort)) throw new Error("Invalid Codex reasoningEffort.");
  if (reasoningEffort === "off") {
    throw new Error('Codex through Nexus Gateway cannot guarantee reasoningEffort "off". Choose an explicit effort such as "low".');
  }

  if (unsupported.length) {
    console.warn(`Codex ignores unsupported execution settings: ${unsupported.join(", ")}. These settings are not enforced.`);
  }

  return { effort: reasoningEffort };
}
