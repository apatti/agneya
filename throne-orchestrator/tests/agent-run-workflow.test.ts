import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { parseEnv } from "node:util";
import { DBOS } from "@dbos-inc/dbos-sdk";
import { AgentRunWorkflow } from "../src/workflows/agentRunWorkflow.js";

test("AgentRunWorkflow runs Pi Durable through DBOS", {
  skip: process.env.AGNEYA_AGENT_RUN_SMOKE !== "1",
  timeout: 180_000,
}, async (t) => {
  const systemDatabaseUrl = process.env.DBOS_SYSTEM_DATABASE_URL;
  assert.ok(systemDatabaseUrl, "Set DBOS_SYSTEM_DATABASE_URL for the workflow smoke test");
  if (!process.env.LITELLM_MASTER_KEY?.trim()) {
    const gatewayEnv = await readFile("../nexus-gateway/litegateway/.env", "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return "";
    });
    const key = parseEnv(gatewayEnv).LITELLM_MASTER_KEY;
    assert.ok(key?.trim(), "Set LITELLM_MASTER_KEY or configure nexus-gateway/litegateway/.env");
    process.env.LITELLM_MASTER_KEY = key;
  }

  DBOS.setConfig({ name: "agneya-throne", systemDatabaseUrl, runAdminServer: false });
  await DBOS.launch();
  try {
    const runId = randomUUID();
    const handle = await DBOS.startWorkflow(AgentRunWorkflow, {
      workflowID: `agent:${runId}`,
    }).workflow({
      harness: "pi-durable",
      request: {
        runId,
        agentId: "test-agent-workflow",
        model: "inkling-2-mini-quality",
        systemPrompt: `
You are a senior backend architect. Follow first-principles design.
Evaluate alternatives and explain trade-offs. Produce a structured technical specification.
        `.trim(),
        task: `
Design a distributed rate limiter using Redis.
Consider concurrency, failure handling, consistency, and scalability.
        `.trim(),
        workingDirectory: process.cwd(),
        toolpolicy: { capabilities: [], networkAccess: false },
        executionPolicy: { reasoningEffort: "high" },
      },
    });
    t.diagnostic(`DBOS workflow ID: ${handle.workflowID}`);

    const result = await handle.getResult();
    assert.equal(result.runId, runId);
    assert.equal(result.status, "completed", result.error);
    const specification = result.result?.trim();
    assert.ok(specification, "Expected a non-empty architecture specification");
    t.diagnostic(specification);

    assert.deepEqual(await DBOS.getEvent(handle.workflowID, "progress", 0), {
      runId, agentId: "test-agent-workflow", model: "inkling-2-mini-quality", harness: "pi-durable", phase: "finished",
    });
  } finally {
    await DBOS.shutdown();
  }
});
