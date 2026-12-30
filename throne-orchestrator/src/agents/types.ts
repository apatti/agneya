import type { AgentRunRequest } from "@sutra/harness";

export type HarnessType = "pi-durable" | "codex";

export interface AgentExecutionRequest {
  harness: HarnessType;
  request: AgentRunRequest;
}
