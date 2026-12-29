import type { ExecutionPolicy, ReasoningEffort } from "./execution-policy.js";
import type { ToolPolicy } from "./tool-policy.js";

export interface AgentRunRequest{
  runId: string;
  agentId: string;
  model: string;
  systemPrompt: string;
  task: string;
  workingDirectory: string;

  toolpolicy: ToolPolicy
  executionPolicy: ExecutionPolicy
}

export type AgentRunStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'canceled'
  | 'interrupted';

export interface AgentRun{
  runId: string;
  sessionId?: string;
  status: AgentRunStatus;
  result?: string;
  error?: string;
}

export interface Agent{
  agentId: string;
  name: string;
  description: string;
  model: string;
  systemPrompt: string;
  reasoningEffort: ReasoningEffort;
  workingDirectory: string;
}
