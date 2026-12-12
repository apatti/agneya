import { resolve } from "node:path";
import type { AgentHarness } from "../contracts/agent-harness.ts";
import type { AgentRun, AgentRunRequest, AgentRunStatus } from "../contracts/types.ts";
import { asObject, CODEX_GATEWAY_PROVIDER_ID, CodexAppServerClient, type RpcNotification } from "./codex-app-server-client.ts";
import { resolveCodexToolPolicy } from "./codex-tool-policy.ts";
import { resolveCodexExecutionPolicy } from "./codex-execution-policy.ts";

type RunState = {
  snapshot: AgentRun;
  turnId?: string;
  entries: Map<string, string>;
  early: RpcNotification[];
  completion: ReturnType<typeof Promise.withResolvers<AgentRun>>;
};

export class CodexHarness implements AgentHarness {
  readonly name = "codex";
  private run?: RunState;
  private client?: CodexAppServerClient;
  private starting = false;
  private closing?: Promise<void>;
  private readonly command?: string;
  private readonly args?: string[];

  constructor(command?: string, args?: string[]) {
    this.command = command;
    this.args = args;
  }

  async start(request: AgentRunRequest): Promise<AgentRun> {
    if (this.starting || this.run || this.closing) throw new Error("This Codex harness already owns a run or is closing.");
    const cwd = resolve(request.workingDirectory);
    const toolConfig = resolveCodexToolPolicy(request.toolpolicy, cwd);
    const executionConfig = resolveCodexExecutionPolicy(request.executionPolicy);

    const gatewayKey = process.env.LITELLM_MASTER_KEY;
    if (!gatewayKey?.trim()) throw new Error("Set LITELLM_MASTER_KEY to use Codex through Nexus Gateway.");

    const run: RunState = {
      snapshot: { runId: request.runId, status: "pending" },
      completion: Promise.withResolvers<AgentRun>(),
      entries: new Map(),
      early: [],
    };
    this.starting = true;
    this.run = run;
    try {
      const env: NodeJS.ProcessEnv = { LITELLM_MASTER_KEY: gatewayKey };
      for (const key of ["PATH", "HOME", "USER", "TMPDIR", "LANG", "CODEX_HOME"] as const) {
        if (process.env[key] !== undefined) env[key] = process.env[key];
      }
      const client = this.client = new CodexAppServerClient(env,
        (event) => this.onNotification(run, event),
        (error) => this.settle(run, "interrupted", error.message),
        toolConfig.appServerArgs, this.command, this.args,
      );
      await client.initialize();
      const config = asObject(asObject(await client.request("config/read", { cwd }))?.config);
      if (!config) throw new Error("Could not verify the effective Codex tool configuration.");
      const mcpServers = config.mcp_servers;
      if (mcpServers != null && (!asObject(mcpServers) ||
          Object.values(asObject(mcpServers) ?? {}).some((server) => asObject(server)?.enabled !== false))) {
        throw new Error("Disable configured Codex MCP servers before using this harness.");
      }

      const started = asObject(await client.request("thread/start", {
        cwd,
        model: request.model,
        modelProvider: CODEX_GATEWAY_PROVIDER_ID,
        developerInstructions: request.systemPrompt,
        ...toolConfig.thread,
        ephemeral: true,
      }));
      const threadId = asObject(started?.thread)?.id;
      if (typeof threadId !== "string") throw new Error("Codex did not return a thread ID.");
      run.snapshot.sessionId = threadId;

      const response = asObject(
        await client.request("turn/start", {
          threadId,
          input: [{
            type: "text",
            text: request.task,
            text_elements: []
          }],
          ...toolConfig.turn,
          ...executionConfig,
        }),
      );
      const turn = asObject(response?.turn);
      if (typeof turn?.id !== "string") {
        throw new Error("Codex did not return a turn ID.");
      }
      run.turnId = turn.id;
      if (run.snapshot.status === "pending") {
        run.snapshot.status = "running";
      }
      for (const event of run.early) this.onNotification(run, event);
      run.early.length = 0;
      this.updateTurn(run, turn);
      return { ...run.snapshot };
    } catch (error) {
      this.settle(run, "failed", error instanceof Error ? error.message : String(error));
      try {
        await this.dispose();
      } catch (cleanupError) {
        console.error("Codex cleanup failed:", cleanupError);
      } finally {
        this.run = undefined;
      }
      throw error;
    } finally {
      this.starting = false;
    }
  }

  async resume(runId: string): Promise<AgentRun> {
    // Ephemeral threads cannot be reattached after the child process is lost.
    return { ...this.getRun(runId).snapshot };
  }

  async getStatus(runId: string): Promise<AgentRunStatus> {
    return this.getRun(runId).snapshot.status;
  }

  async waitForCompletion(runId: string): Promise<AgentRun> {
    return { ...await this.getRun(runId).completion.promise };
  }

  async stop(runId: string): Promise<void> {
    const run = this.getRun(runId);
    if (run.snapshot.status !== "pending" && run.snapshot.status !== "running") return;
    if (!run.turnId) throw new Error("Wait for start() to return before interrupting a Codex turn.");
    await this.client?.request("turn/interrupt", { threadId: run.snapshot.sessionId, turnId: run.turnId });
  }

  async close(): Promise<void> {
    if (this.starting) throw new Error("Wait for start() to settle before closing the Codex harness.");
    if (this.closing) return this.closing;
    if (this.run) this.settle(this.run, "interrupted", "Codex harness closed.");
    this.closing = this.dispose();
    try {
      await this.closing;
    } finally {
      this.run = undefined;
      this.closing = undefined;
    }
  }

  private getRun(runId: string): RunState {
    if (!this.run || this.run.snapshot.runId !== runId) {
      throw new Error(`Run ${runId} is not loaded. Codex restart recovery is not implemented.`);
    }
    return this.run;
  }

  private async dispose(): Promise<void> {
    try {
      await this.client?.close();
    } finally {
      this.client = undefined;
    }
  }

  private onNotification(run: RunState, event: RpcNotification): void {
    if (event.method !== "turn/completed" && event.method !== "item/completed") return;
    const params = asObject(event.params);
    if (!params || params.threadId !== run.snapshot.sessionId) return;
    if (!run.turnId) {
      run.early.push(event);
      return;
    }
    if (event.method === "item/completed" && params.turnId === run.turnId) {
      this.recordMessage(run, params.item);
    } else if (event.method === "turn/completed") {
      const turn = asObject(params.turn);
      if (turn?.id === run.turnId) this.updateTurn(run, turn);
    }
  }

  private recordMessage(run: RunState, value: unknown): void {
    const item = asObject(value);
    if (item?.type === "agentMessage" && item.phase !== "commentary" && typeof item.id === "string" && typeof item.text === "string") {
      run.entries.set(item.id, item.text);
    }
  }

  private updateTurn(run: RunState, turn: Record<string, unknown>): void {
    if (Array.isArray(turn.items)) for (const item of turn.items) this.recordMessage(run, item);
    switch (turn.status) {
      case "completed": this.settle(run, "completed"); break;
      case "interrupted": this.settle(run, "canceled"); break;
      case "failed": this.settle(run, "failed", String(asObject(turn.error)?.message ?? "Codex turn failed.")); break;
    }
  }

  private settle(run: RunState, status: "completed" | "failed" | "canceled" | "interrupted", error?: string): void {
    if (run.snapshot.status !== "pending" && run.snapshot.status !== "running") return;
    run.snapshot.status = status;
    if (error !== undefined) run.snapshot.error = error;
    if (status === "completed" && run.entries.size) run.snapshot.result = [...run.entries.values()].join("\n");
    run.completion.resolve({ ...run.snapshot });
  }
}
