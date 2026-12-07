export type ReasoningEffort =
  | 'off'
  | 'minimal'
  | 'low'
  | 'medium'
  | 'high'
  | 'xhigh'
  | 'max';

export interface ExecutionPolicy {
  reasoningEffort: ReasoningEffort;

  maxOutputTokens?: number;
  contextBudget?: number;
  maxTurns?: number;
  temperature?: number;
}
