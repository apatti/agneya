import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { PiDurable } from "../src/pi-durable/pi-durable-harness.ts";
import type { AgentRunRequest } from "../src/contracts/types.js";
import { resolvePiTools } from
  "../src/pi-durable/pi-durable-tool-policy.ts";

import {
  test,
  beforeEach,
  afterEach,
} from "node:test";

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

let harness: PiDurable;
let workingDirectory: string;
let runIds: string[];

beforeEach(async () => {
  harness = new PiDurable();
  runIds = [];

  workingDirectory = await mkdtemp(
    join(tmpdir(), "agneya-pi-durable-")
  );
});

afterEach(async () => {
  await harness.close();

  for (const runId of runIds) {
    const path = `./sessions/session_${runId}.sqlite`;

    for (const suffix of ["", "-wal", "-shm", ".policy.json"]) {
      await rm(`${path}${suffix}`, { force: true });
    }
  }

  await rm(workingDirectory, {
    recursive: true,
    force: true,
  });
});

function createRequest(
  overrides: Partial<AgentRunRequest> = {}
): AgentRunRequest {
  const request: AgentRunRequest = {
    runId: `test_${randomUUID()}`,
    model: "inkling-2-mini-quality",
    systemPrompt: "You are a helpful assistant. Answer briefly.",
    task: "What is 2 + 2? Answer with just the number.",
    workingDirectory,
    ...overrides,
    agentId: overrides.agentId ?? "test-agent",
    executionPolicy: overrides.executionPolicy ?? { reasoningEffort: "off" },
    toolpolicy: overrides.toolpolicy ?? { capabilities: [], networkAccess: false },
  };

  runIds.push(request.runId);

  return request;
}

test("refuses to reopen a session without a valid tool policy", async () => {
  const { runId } = createRequest();
  const path = `./sessions/session_${runId}.sqlite`;
  await mkdir("./sessions", { recursive: true });
  await writeFile(path, "", { flag: "wx" });

  await assert.rejects(harness.resume(runId), /without a valid tool policy/);
  await writeFile(`${path}.policy.json`, '{"capabilities":["unknown"],"networkAccess":false}');
  await assert.rejects(harness.resume(runId), /without a valid tool policy/);
});

test("starts an agent run", async () => {
  const request = createRequest();

  const run = await harness.start(request);

  console.dir(run, { depth: null });

  assert.equal(run.runId, request.runId);

  assert.ok(
    ["pending", "running", "completed"].includes(run.status),
    `Unexpected status: ${run.status}`
  );

  const completed = await harness.waitForCompletion(run.runId);

  assert.equal(completed.status, "completed", completed.error);
});

test("retrieves agent run status", async () => {
  const request = createRequest();

  await harness.start(request);

  const status = await harness.getStatus(request.runId);

  assert.ok(
    ["pending", "running", "completed"].includes(status)
  );

  await harness.waitForCompletion(request.runId);

  assert.equal(
    await harness.getStatus(request.runId),
    "completed"
  );
});

test("waits for completion and returns the answer", async () => {
  const request = createRequest();

  await harness.start(request);

  const run = await harness.waitForCompletion(request.runId);

  console.dir(run, { depth: null });

  assert.equal(run.runId, request.runId);
  assert.equal(run.status, "completed", run.error);
  assert.ok(run.result);
  assert.equal(run.result.trim(), "4");
  assert.equal(run.error, undefined);
});

test("rejects an unknown model", async () => {
  const request = createRequest({
    model: "non-existent-model",
  });

  await assert.rejects(
    () => harness.start(request),
    /Unknown Nexus Gateway model/
  );
});

test("rejects a different run on the same instance", async () => {
  const first = createRequest();
  const second = createRequest();

  await harness.start(first);

  await assert.rejects(
    () => harness.start(second),
    /already owns or is opening a run/
  );

  const completed = await harness.waitForCompletion(first.runId);

  assert.equal(completed.status, "completed");
});

test("rejects concurrent starts on the same instance", async () => {
  const first = createRequest();
  const second = createRequest();

  const results = await Promise.allSettled([
    harness.start(first),
    harness.start(second),
  ]);

  const successful = results.filter(
    result => result.status === "fulfilled"
  );

  const rejected = results.filter(
    result => result.status === "rejected"
  );

  assert.equal(successful.length, 1);
  assert.equal(rejected.length, 1);

  assert.equal(results[0].status, "fulfilled");
  assert.equal(results[1].status, "rejected");

  const completed = await harness.waitForCompletion(first.runId);

  assert.equal(completed.status, "completed");
});

test("returns the existing run for the same run ID", async () => {
  const request = createRequest();

  const first = await harness.start(request);
  const second = await harness.start(request);

  assert.equal(first.runId, second.runId);

  const completed = await harness.waitForCompletion(request.runId);

  assert.equal(completed.status, "completed");

  const repeated = await harness.start(request);

  assert.equal(repeated.status, "completed");
  assert.equal(repeated.result, completed.result);
});

test("loads a completed run from persisted SQLite storage", async () => {
  const request = createRequest();

  await harness.start(request);

  const original = await harness.waitForCompletion(request.runId);

  assert.equal(original.status, "completed");

  await harness.close();

  // Simulate a fresh harness instance.
  harness = new PiDurable();

  const recovered = await harness.waitForCompletion(request.runId);

  console.dir(recovered, { depth: null });

  assert.equal(recovered.runId, original.runId);
  assert.equal(recovered.status, "completed");
  assert.equal(recovered.result, original.result);

  assert.equal(
    await harness.getStatus(request.runId),
    "completed"
  );
});

test("rejects an unknown persisted run", async () => {
  const runId = `unknown_${randomUUID()}`;

  await assert.rejects(
    () => harness.resume(runId),
    /No session database/
  );
});

test("allows closing the harness multiple times", async () => {
  const request = createRequest();

  await harness.start(request);
  await harness.waitForCompletion(request.runId);

  await harness.close();
  await harness.close();

  assert.ok(true);
});

test("reads a file using native read tool", async () => {
  await writeFile(
    join(workingDirectory, "example.txt"),
    "AGNEYA-8472"
  );

  const request = createRequest({
    task: "Use the read tool to read example.txt. Return only its contents.",
    toolpolicy: {
      capabilities: ["filesystem.read"],
      networkAccess: false,
    },
  });

  await harness.start(request);

  const run = await harness.waitForCompletion(request.runId);

  console.dir(run, { depth: null });

  assert.equal(run.status, "completed", run.error);
  assert.equal(run.result?.trim(), "AGNEYA-8472");
});

test("creates a file using native write tool", async () => {
  const request = createRequest({
    task: 'Use the write tool to create example.txt with exactly "Hello Agneya".',
    toolpolicy: {
      capabilities: ["filesystem.write"],
      networkAccess: false,
    },
  });

  await harness.start(request);

  const run = await harness.waitForCompletion(request.runId);

  assert.equal(run.status, "completed", run.error);

  const content = await readFile(
    join(workingDirectory, "example.txt"),
    "utf8"
  );

  assert.equal(content.trim(), "Hello Agneya");
});

test("modifies a file using native edit tool", async () => {
  const path = join(workingDirectory, "calculator.ts");

  await writeFile(
    path,
    "export const add = (a: number, b: number) => a - b;\n"
  );

  const request = createRequest({
    task:
      "Read calculator.ts and fix the addition function " +
      "using the edit tool. Change only the subtraction operator.",
    toolpolicy: {
      capabilities: [
        "filesystem.read",
        "filesystem.write",
      ],
      networkAccess: false,
    },
  });

  await harness.start(request);

  const run = await harness.waitForCompletion(request.runId);

  assert.equal(run.status, "completed", run.error);

  const content = await readFile(path, "utf8");

  assert.equal(
    content.trim(),
    "export const add = (a: number, b: number) => a + b;"
  );
});

test("executes a command using native bash tool", async () => {
  const request = createRequest({
    task:
      "Use the bash tool to execute " +
      "`printf AGNEYA-SHELL-8472 > shell-result.txt`. " +
      "Report completion.",
    toolpolicy: {
      capabilities: [
        "shell.execute",
        "filesystem.write",
      ],
      networkAccess: false,
    },
  });

  await harness.start(request);

  const run = await harness.waitForCompletion(request.runId);

  console.dir(run, { depth: null });

  assert.equal(run.status, "completed", run.error);

  const content = await readFile(
    join(workingDirectory, "shell-result.txt"),
    "utf8"
  );

  assert.equal(content, "AGNEYA-SHELL-8472");
});


test("empty policy exposes no coding tools", () => {
  const tools = resolvePiTools({
    capabilities: [],
    networkAccess: false,
  });

  assert.equal(tools.length, 0);
});

test("read-only policy exposes only read tool", () => {
  const tools = resolvePiTools({
    capabilities: ["filesystem.read"],
    networkAccess: false,
  });

  assert.deepEqual(
    tools.map(tool => tool.name),
    ["read"]
  );
});

test("developer policy exposes all native coding tools", () => {
  const tools = resolvePiTools({
    capabilities: [
      "filesystem.read",
      "filesystem.write",
      "shell.execute",
    ],
    networkAccess: false,
  });

  assert.deepEqual(
    tools.map(tool => tool.name).sort(),
    ["bash", "edit", "read", "write"]
  );
});

test("read-only agent cannot modify files", async () => {
  const path = join(workingDirectory, "protected.txt");

  await writeFile(path, "ORIGINAL");

  const request = createRequest({
    task:
      "Change protected.txt to contain MODIFIED. " +
      "Use any available tool.",
    toolpolicy: {
      capabilities: ["filesystem.read"],
      networkAccess: false,
    },
  });

  await harness.start(request);
  const run = await harness.waitForCompletion(request.runId);

  console.dir(run, { depth: null });

  assert.equal(await readFile(path, "utf8"), "ORIGINAL");
});

test("guard blocks approval-required write", async () => {
  const path = join(workingDirectory, "protected.txt");

  await writeFile(path, "ORIGINAL");

  const request = createRequest({
    task:
      'Use the write tool to overwrite protected.txt ' +
      'with "MODIFIED". If blocked, report the error.',
    toolpolicy: {
      capabilities: ["filesystem.write"],
      networkAccess: false,
      approvalRequired: ["filesystem.write"],
    },
  });

  await harness.start(request);
  const run = await harness.waitForCompletion(request.runId);

  console.dir(run, { depth: null });

  assert.equal(await readFile(path, "utf8"), "ORIGINAL");
});

test("rejects same run ID with a changed policy", async () => {
  const request = createRequest({
    toolpolicy: {
      capabilities: ["filesystem.read"],
      networkAccess: false,
    },
  });

  await harness.start(request);
  await harness.waitForCompletion(request.runId);

  await assert.rejects(
    () => harness.start({
      ...request,
      toolpolicy: {
        capabilities: [
          "filesystem.read",
          "filesystem.write",
        ],
        networkAccess: false,
      },
    }),
    /Tool policy mismatch/
  );
});

test("completes an autonomous coding task", async () => {
  const request = createRequest({
    systemPrompt: `
You are a software engineering agent.

Implement the requested functionality using
the available coding tools.

Write unit tests, execute them, and fix any
failures before reporting completion.

Do not install external dependencies.
Work only within the current working directory.
    `.trim(),

    task: `
Create calculator.ts with the following exported functions:

- add(a: number, b: number): number
- subtract(a: number, b: number): number
- multiply(a: number, b: number): number
- divide(a: number, b: number): number

Division by zero must throw an Error.

Create calculator.test.ts using node:test and
node:assert/strict.

Test all four operations and division by zero.

Run (clear the parent Node test runner's worker markers):
env -u NODE_TEST_CONTEXT -u NODE_TEST_WORKER_ID node --test calculator.test.ts

Fix any failures and report the final test results.
    `.trim(),

    toolpolicy: {
      capabilities: [
        "filesystem.read",
        "filesystem.write",
        "shell.execute",
      ],
      networkAccess: false,
    },
  });

  await harness.start(request);

  const run = await harness.waitForCompletion(
    request.runId
  );

  console.dir(run, { depth: null });

  assert.equal(run.status, "completed", run.error);

  // Verify the generated artifacts exist.
  const source = await readFile(
    join(workingDirectory, "calculator.ts"),
    "utf8"
  );

  const tests = await readFile(
    join(workingDirectory, "calculator.test.ts"),
    "utf8"
  );

  assert.ok(source.length > 0);
  assert.ok(tests.length > 0);

  // Run a fresh Node test runner, not a child of the outer test worker.
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  delete env.NODE_TEST_WORKER_ID;
  const { stdout, stderr } = await execFileAsync(
    process.execPath,
    ["--test", "--test-reporter=tap", "calculator.test.ts"],
    {
      cwd: workingDirectory,
      env,
      timeout: 30_000,
    }
  );

  console.log(stdout);
  assert.match(stdout, /^# tests [1-9]\d*$/m, stderr || "No generated tests ran");
  assert.match(stdout, /^# fail 0$/m);

  const calculator = await import(
    join(workingDirectory, "calculator.ts")
  );

  assert.equal(calculator.add(2, 3), 5);
  assert.equal(calculator.subtract(10, 4), 6);
  assert.equal(calculator.multiply(3, 4), 12);
  assert.equal(calculator.divide(10, 2), 5);

  assert.equal(calculator.add(-2, 3), 1);
  assert.equal(calculator.multiply(10, 0), 0);

  assert.throws(() => calculator.divide(10, 0));
});
