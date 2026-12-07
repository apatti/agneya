import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { PiDurable } from "../src/pi-durable/pi-durable-harness.ts";
import type { AgentRunRequest } from "../src/contracts/types.js";

import {
  test,
  beforeEach,
  afterEach,
} from "node:test";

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

    for (const suffix of ["", "-wal", "-shm"]) {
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
  };

  runIds.push(request.runId);

  return request;
}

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
