import type { AgentRunRequest } from "@agneya/harness";

export type HarnessType = "pi-durable" | "codex";

export interface AgentExecutionRequest {
  harness: HarnessType;
  request: AgentRunRequest;
}
