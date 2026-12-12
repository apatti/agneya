import { isReasoningEffort, type ExecutionPolicy } from "../contracts/execution-policy.ts";

export function resolvePiExecutionPolicy(policy: ExecutionPolicy) {
  const { reasoningEffort, maxOutputTokens, contextBudget, maxTurns, temperature } = policy;
  const unsupported = Object.entries({ maxOutputTokens, contextBudget, temperature })
    .filter(([, value]) => value !== undefined)
    .map(([name]) => name);
  if (unsupported.length) throw new Error(`Unsupported Pi Durable execution settings: ${unsupported.join(", ")}.`);
  if (!isReasoningEffort(reasoningEffort)) throw new Error("Invalid Pi Durable reasoningEffort.");
  if (maxTurns !== undefined && (!Number.isSafeInteger(maxTurns) || maxTurns < 1)) {
    throw new Error("Pi Durable maxTurns must be a positive integer.");
  }

  return { thinkingLevel: reasoningEffort, maxTurns };
}
