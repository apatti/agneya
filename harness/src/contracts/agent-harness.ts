import { AgentRunRequest, AgentRun, AgentRunStatus } from "./types.js";

export interface AgentHarness {
  readonly name: string;

  start(request: AgentRunRequest): Promise<AgentRun>;

  resume(runId: string): Promise<AgentRun>;

  stop(runId: string): Promise<void>;

  getStatus(runId: string): Promise<AgentRunStatus>;

  waitForCompletion(runId: string): Promise<AgentRun>;

  close(): Promise<void>;
}
