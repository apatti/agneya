import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { CodexHarness } from "../src/codex/codex-harness.ts";
import type { AgentRunRequest } from "../src/contracts/types.ts";

async function setup(t: TestContext) {
  const harness = new CodexHarness();
  const dir = await mkdtemp(join(tmpdir(), "agneya-codex-smoke-"));
  t.after(async () => {
    try { await harness.close(); }
    finally { await rm(dir, { recursive: true, force: true }); }
  });
  return { harness, workingDirectory: await realpath(dir) };
}

const baseRequest = {
  runId: "codex-smoke", agentId: "test-agent",
  systemPrompt: "Follow the task exactly. Work only in the current directory.",
  executionPolicy: { reasoningEffort: "low" },
} satisfies Partial<AgentRunRequest>;

test("local: Codex creates a file through the workspace sandbox", {
  skip: process.env.AGNEYA_CODEX_LOCAL_SMOKE !== "1",
  timeout: 120_000,
}, async (t) => {
  const { harness, workingDirectory } = await setup(t);
  const run = await harness.start({
    ...baseRequest, workingDirectory, model: "inkling-2-mini-quality",
    task: 'Use the available tools to create answer.txt containing exactly "4" followed by a newline. Do not create other files.',
    toolpolicy: { capabilities: ["filesystem.read", "filesystem.write", "shell.execute"], networkAccess: false },
  });
  const finished = await harness.waitForCompletion(run.runId);
  assert.equal(finished.status, "completed", finished.error);
  assert.equal(await readFile(join(workingDirectory, "answer.txt"), "utf8"), "4\n");
});

test("hosted: Codex receives a final answer through Nexus Gateway Responses", {
  skip: process.env.AGNEYA_CODEX_HOSTED_SMOKE !== "1",
  timeout: 120_000,
}, async (t) => {
  const { harness, workingDirectory } = await setup(t);
  const run = await harness.start({
    ...baseRequest, workingDirectory, model: "gpt-6.2-sol",
    task: "What is 2 + 2? Reply with just the number.",
    toolpolicy: { capabilities: [], networkAccess: false },
  });
  const finished = await harness.waitForCompletion(run.runId);
  assert.equal(finished.status, "completed", finished.error);
  assert.equal(finished.result?.trim(), "4");
});
