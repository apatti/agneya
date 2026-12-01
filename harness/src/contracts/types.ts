export interface AgentRunRequest{
  runId: string;
  agentId: string;
  model: string;
  systemPrompt: string;
  task: string;
  workingDirectory: string;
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
