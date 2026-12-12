import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { lstat, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { promisify } from "node:util";
import { CodexHarness } from "../src/codex/codex-harness.ts";
import type { AgentRunRequest } from "../src/contracts/types.ts";

const execFileAsync = promisify(execFile);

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

test("local: Codex completes an autonomous coding task", {
  skip: process.env.AGNEYA_CODEX_LOCAL_SMOKE !== "1",
  timeout: 180_000,
}, async (t) => {
  const { harness, workingDirectory } = await setup(t);
  const run = await harness.start({
    ...baseRequest,
    workingDirectory,
    model: "inkling-2-mini-quality",
    task: `
Create calculator.ts exporting these functions:
- add(a: number, b: number): number
- subtract(a: number, b: number): number
- multiply(a: number, b: number): number
- divide(a: number, b: number): number

Division by zero must throw an Error.

Create calculator.test.ts using node:test and node:assert/strict.
Import the implementation from ./calculator.ts.
Test all four operations and division by zero.

Run node --test calculator.test.ts and fix any failures.
Do not install external dependencies.
    `.trim(),
    toolpolicy: {
      capabilities: ["filesystem.read", "filesystem.write", "shell.execute"],
      networkAccess: false,
    },
  });

  const finished = await harness.waitForCompletion(run.runId);
  assert.equal(finished.status, "completed", finished.error);

  for (const filename of ["calculator.ts", "calculator.test.ts"]) {
    const path = join(workingDirectory, filename);
    assert.ok((await lstat(path)).isFile(), `Expected a regular file: ${filename}`);
    assert.ok((await readFile(path, "utf8")).trim(), `Expected a non-empty file: ${filename}`);
  }

  // Don't pass credentials, NODE_OPTIONS, or the parent test runner's worker markers.
  const { stdout } = await execFileAsync(process.execPath, [
    "--permission", `--allow-fs-read=${workingDirectory}`,
    "--test", "--test-isolation=none", "--test-reporter=tap", "calculator.test.ts",
  ], { cwd: workingDirectory, timeout: 30_000, env: {} });
  t.diagnostic(stdout.trim());
  assert.match(stdout, /^# tests [1-9]\d*$/m);
  assert.match(stdout, /^# fail 0$/m);
  assert.match(stdout, /^# pass [1-9]\d*$/m);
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
