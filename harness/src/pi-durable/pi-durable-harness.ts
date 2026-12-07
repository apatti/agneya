import type { AgentHarness } from "../contracts/agent-harness.js";
import type { AgentRun, AgentRunRequest, AgentRunStatus } from "../contracts/types.js";
import { mkdir, stat } from "node:fs/promises";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { AssistantEntry, createRegistry, Harness, type Conversation, type Submission, type SubmissionRecord, type Tx } from "@earendil-works/pi-durable";
import { createModels } from "@earendil-works/pi-ai/models";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { nexusGateWayLiteProvider } from "./nexus-gateway-litellm-provider.ts";

type LoadedRun = { runId: string; harness: Harness; root: Conversation; submission: Submission };

export class PiDurable implements AgentHarness {
  readonly name = "pi-durable";
  private activeRun?: LoadedRun;
  private opening = false;
  readonly context = BACKGROUND_CONTEXT;
  readonly models = createModels();

  async start(request: AgentRunRequest): Promise<AgentRun> {
    if (this.activeRun?.runId === request.runId) {
      return this.describeRun(
        this.activeRun,
        await this.activeRun.submission.status(this.context)
      )
    }

    if (this.opening || this.activeRun) {
        throw new Error(
          "This PiDurable instance already owns or is opening a run."
        );
    }

    const path = sessionPath(request.runId);
    const context = this.context;
    this.opening = true;
    let harness: Harness | undefined;
    try {
      const provider = nexusGateWayLiteProvider();
      this.models.setProvider(provider);
      await this.models.refresh();
      const model = this.models.getModel(provider.id, request.model);
      if (!model) throw new Error(`Unknown Nexus Gateway model: ${request.model}`);

      await mkdir("./sessions", { recursive: true, mode: 0o700 });
      harness = await this.openHarness(path);

      const root = await harness.root(context, {
        agent: {
          model: { provider: provider.id, modelId: request.model },
          instructions: request.systemPrompt,
          cwd: request.workingDirectory,
        },
      });
      const submission = await root.submit(
        { type: "input", content: request.task, requestId: request.runId },
        context,
      );
      const loaded = { runId: request.runId, harness, root, submission };
      const run = await this.describeRun(loaded, await submission.status(context));
      this.activeRun = loaded;
      return run;
    } catch (error) {
      await harness?.close(context);
      throw error;
    } finally {
      this.opening = false;
    }
  }

  async resume(runId: string): Promise<AgentRun> {
    const run = await this.loadRun(runId);
    run.harness.resume();
    return this.describeRun(run, await run.submission.status(this.context));
  }

  async stop(runId: string): Promise<void> {
    const { submission, root } = await this.loadRun(runId);
    if (await submission.abort(this.context) === "already_placed") {
      // Agneya dedicates this root conversation to one run.
      await root.abort(this.context);
    }
  }

  async getStatus(runId: string): Promise<AgentRunStatus> {
    const run = await this.loadRun(runId);

    return toAgentRunStatus(
      await run.submission.status(this.context)
    );
  }

  async waitForCompletion(runId: string): Promise<AgentRun> {
    const run = await this.loadRun(runId);
    const record = await run.submission.wait(this.context);
    return this.describeRun(run, record);
  }

  async close(): Promise<void> {
    if (!this.activeRun) return;

    await this.activeRun.harness.close(this.context);
    this.activeRun = undefined;
  }

  private async loadRun(runId: string): Promise<LoadedRun> {
    if (this.activeRun?.runId === runId) return this.activeRun;
    if (this.opening || this.activeRun) {
      throw new Error("This PiDurable instance already owns or is opening a run.");
    }

    const path = sessionPath(runId);
    const context = this.context;
    this.opening = true;
    let harness: Harness | undefined;
    try {
      // SQLite opens or creates files. Do not open a new database for an unknown run.
      const info = await stat(path, { throwIfNoEntry: false });
      if (!info?.isFile()) throw new Error(`No session database for run ${runId}.`);
      const provider = nexusGateWayLiteProvider();
      this.models.setProvider(provider);
      await this.models.refresh();
      harness = await this.openHarness(path);
      const root = await harness.root(context);
      const record = await root.commit((tx: Tx) => tx.submissionByRequest(root.id, runId), context);
      const submission = record && await harness.submission(record.id, context);
      if (!submission) throw new Error(`No saved submission for run ${runId}.`);

      this.activeRun = { runId, harness, root, submission };
      return this.activeRun;
    } catch (error) {
      await harness?.close(context);
      throw error;
    } finally {
      this.opening = false;
    }
  }

  private async openHarness(path: string): Promise<Harness> {
    const storage = await openNodeSqliteStorage(path);
    return Harness.open(storage, { models: this.models, registry: createRegistry() }, this.context);
  }

  private async describeRun({ runId, root }: LoadedRun, record: SubmissionRecord): Promise<AgentRun> {
    const context = this.context;
    const run: AgentRun = { runId, status: toAgentRunStatus(record) };
    if (record.status === "done" && record.answer !== undefined) {
      const answerId = record.answer;
      const answer = await root.commit((tx: Tx) => tx.entry(AssistantEntry, answerId), context);
      const message = answer?.model?.[0];
      if (message?.role === "assistant") {
        run.result = message.content.flatMap((part) => part.type === "text" ? [part.text] : []).join("");
      }
    } else if (record.status === "unanswered") {
      run.error = record.reason;
    }
    return run;
  }
}

function sessionPath(runId: string): string {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(runId)) {
    throw new Error("runId must be 1–128 letters, digits, underscores, or hyphens.");
  }
  return `./sessions/session_${runId}.sqlite`;
}

function toAgentRunStatus(record: SubmissionRecord): AgentRunStatus {
  const status = record.status;
  switch (status) {
    case "queued": return "pending";
    case "placed": return "running";
    case "done": return "completed";
    case "unanswered":
      if (record.reason === "aborted") return "canceled";
      if (record.reason === "interrupted") return "interrupted";
      return "failed";
  }
  throw new Error(`Unexpected Pi Durable submission status: ${status}`);
}
