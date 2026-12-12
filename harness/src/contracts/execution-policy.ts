export const REASONING_EFFORTS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

export function isReasoningEffort(value: unknown): value is ReasoningEffort {
  return REASONING_EFFORTS.some((effort) => effort === value);
}

export interface ExecutionPolicy {
  reasoningEffort: ReasoningEffort;

  maxOutputTokens?: number;
  contextBudget?: number;
  maxTurns?: number;
  temperature?: number;
}
