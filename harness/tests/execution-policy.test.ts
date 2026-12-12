import assert from "node:assert/strict";
import { test } from "node:test";
import { resolvePiExecutionPolicy } from "../src/pi-durable/pi-durable-execution-policy.ts";
import { PiDurable } from "../src/pi-durable/pi-durable-harness.ts";

test("Pi uses the requested thinking level and native tool-round limit", () => {
  assert.deepEqual(resolvePiExecutionPolicy({ reasoningEffort: "high", maxTurns: 3 }), {
    thinkingLevel: "high", maxTurns: 3,
  });
  assert.throws(() => resolvePiExecutionPolicy({ reasoningEffort: "low", maxTurns: 0 }), /positive integer/);
});

test("Pi rejects unsupported execution budgets before opening a run", async () => {
  const harness = new PiDurable();
  await assert.rejects(harness.start({
    runId: "offline", agentId: "test", model: "not-used", systemPrompt: "", task: "", workingDirectory: ".",
    toolpolicy: { capabilities: [], networkAccess: false },
    executionPolicy: { reasoningEffort: "off", maxOutputTokens: 100, contextBudget: 200, temperature: 0 },
  }), /Unsupported Pi Durable execution settings: maxOutputTokens, contextBudget, temperature/);
});
