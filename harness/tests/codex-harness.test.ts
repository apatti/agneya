import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { CodexHarness } from "../src/codex/codex-harness.ts";
import { CodexAppServerClient } from "../src/codex/codex-app-server-client.ts";
import { resolveCodexToolPolicy } from "../src/codex/codex-tool-policy.ts";
import type { AgentRunRequest } from "../src/contracts/types.ts";

const originalGatewayKey = process.env.LITELLM_MASTER_KEY;
const mockGatewayKey = "mock-gateway-key";
before(() => { process.env.LITELLM_MASTER_KEY = mockGatewayKey; });
after(() => {
  if (originalGatewayKey === undefined) delete process.env.LITELLM_MASTER_KEY;
  else process.env.LITELLM_MASTER_KEY = originalGatewayKey;
});

const request: AgentRunRequest = {
  runId: "fake-run", agentId: "test-agent", model: "fake-model", workingDirectory: process.cwd(),
  systemPrompt: "Be brief", task: "Say hello", toolpolicy: { capabilities: [], networkAccess: false },
  executionPolicy: { reasoningEffort: "low" },
};

const server = `
  const assert = require('node:assert/strict');
  assert.equal(process.env.LITELLM_MASTER_KEY, ${JSON.stringify(mockGatewayKey)});
  assert.equal(process.env.OPENAI_API_KEY, undefined);
  const rl = require('node:readline').createInterface({ input: process.stdin });
  const send = message => console.log(JSON.stringify(message));
  const completed = (status, items) => send({ method: 'turn/completed', params: { threadId: 'thread', turn: { id: 'turn', status, items } } });
  let initialized = false;
  const workspace = process.argv[1] === 'workspace';
  let cwd;
  rl.on('line', line => {
    const { id, method, params } = JSON.parse(line);
    const reply = result => send({ id, result });
    switch (method) {
      case 'initialize': reply({}); break;
      case 'initialized': initialized = true; break;
      case 'config/read':
        reply({ config: { mcp_servers: process.argv[1] === 'mcp' ? { example: { enabled: true } } : {} } });
        break;
      case 'thread/start':
        assert.equal(initialized, true);
        assert.equal(params.model, process.argv[1] === 'unknown-model' ? 'missing-model' : 'fake-model');
        assert.equal(params.modelProvider, 'agneya_gateway');
        cwd = params.cwd;
        assert.equal(params.sandbox, workspace ? 'workspace-write' : 'read-only');
        assert.equal(params.approvalPolicy, 'never');
        reply({ thread: { id: 'thread' } });
        break;
      case 'turn/start':
        assert.equal(params.threadId, 'thread');
        assert.equal(params.input[0].text, 'Say hello');
        assert.equal(params.effort, 'low');
        for (const key of ['maxOutputTokens', 'contextBudget', 'maxTurns', 'temperature']) {
          assert.equal(Object.hasOwn(params, key), false);
        }
        assert.deepEqual(params.sandboxPolicy, workspace
          ? { type: 'workspaceWrite', writableRoots: [cwd], networkAccess: false, excludeTmpdirEnvVar: true, excludeSlashTmp: true }
          : { type: 'readOnly', networkAccess: false });
        if (process.argv[1] === 'fast' || workspace) completed('completed', [{ id: 'message', type: 'agentMessage', text: 'Hello' }]);
        reply({ turn: { id: 'turn', status: 'inProgress' } });
        if (process.argv[1] === 'unknown-model') {
          send({ method: 'turn/completed', params: { threadId: 'thread', turn: {
            id: 'turn', status: 'failed', error: { message: 'Unknown gateway model: missing-model' },
          } } });
        }
        if (process.argv[1] === 'disconnect') setTimeout(() => process.exit(0), 10);
        break;
      case 'turn/interrupt':
        assert.deepEqual(params, { threadId: 'thread', turnId: 'turn' });
        reply({});
        completed('interrupted', []);
        break;
      default: throw new Error('unexpected method: ' + method);
    }
  });
`;

function fakeHarness(mode: string): CodexHarness {
  return new CodexHarness(process.execPath, ["-e", server, mode]);
}

test("captures a turn that completes before turn/start responds", async (t) => {
  const harness = fakeHarness("fast");
  t.after(() => harness.close());
  const started = await harness.start(request);
  assert.equal(started.sessionId, "thread");
  assert.deepEqual(await harness.waitForCompletion(request.runId), {
    runId: request.runId, sessionId: "thread", status: "completed", result: "Hello",
  });
});

test("returns running, then interrupts the existing turn", async (t) => {
  const harness = fakeHarness("slow");
  t.after(() => harness.close());
  assert.equal((await harness.start(request)).status, "running");
  assert.equal(await harness.getStatus(request.runId), "running");
  assert.equal((await harness.resume(request.runId)).status, "running");
  const finished = harness.waitForCompletion(request.runId);
  await harness.stop(request.runId);
  assert.equal((await finished).status, "canceled");
  assert.equal(await harness.getStatus(request.runId), "canceled");
});

test("disconnect settles the run as interrupted", async (t) => {
  const harness = fakeHarness("disconnect");
  t.after(() => harness.close());
  await harness.start(request);
  assert.equal((await harness.waitForCompletion(request.runId)).status, "interrupted");
});

test("rejects concurrent starts and a second start while a run is loaded", async (t) => {
  const harness = fakeHarness("slow");
  t.after(() => harness.close());
  const first = harness.start(request);
  await assert.rejects(harness.start({ ...request, runId: "another-run" }), /already owns a run/);
  await first;
  await assert.rejects(harness.start(request), /already owns a run/);
  await assert.rejects(harness.start({ ...request, runId: "another-run" }), /already owns a run/);
  assert.equal(await harness.getStatus(request.runId), "running");
});

test("reports an unknown upstream model as a failed turn", async (t) => {
  const harness = fakeHarness("unknown-model");
  t.after(() => harness.close());
  await harness.start({ ...request, model: "missing-model" });
  const finished = await harness.waitForCompletion(request.runId);
  assert.equal(finished.status, "failed");
  assert.match(finished.error ?? "", /Unknown gateway model/);
});

test("close interrupts an active run, is repeatable, and unloads the run", async (t) => {
  const harness = fakeHarness("slow");
  t.after(() => harness.close());
  await harness.start(request);
  const completion = harness.waitForCompletion(request.runId);
  await Promise.all([harness.close(), harness.close()]);
  assert.equal((await completion).status, "interrupted");
  await harness.close();

  await assert.rejects(harness.resume(request.runId), /not loaded/);
  await assert.rejects(new CodexHarness().resume(request.runId), /not loaded/);
  await assert.rejects(harness.getStatus(request.runId), /not loaded/);
  await assert.rejects(harness.waitForCompletion(request.runId), /not loaded/);
  await assert.rejects(harness.stop(request.runId), /not loaded/);
});

test("preserves the start error and unloads the run if cleanup fails", async (t) => {
  const closeClient = CodexAppServerClient.prototype.close;
  t.mock.method(CodexAppServerClient.prototype, "close", async function (this: CodexAppServerClient) {
    await closeClient.call(this);
    throw new Error("cleanup failed");
  });
  const log = t.mock.method(console, "error", () => {});
  const harness = fakeHarness("mcp");
  await assert.rejects(harness.start(request), /Disable configured Codex MCP servers/);
  await assert.rejects(harness.getStatus(request.runId), /not loaded/);
  await assert.rejects(harness.start(request), /Disable configured Codex MCP servers/);
  assert.equal(log.mock.callCount(), 2);
});

test("unloads the run even when close reports a cleanup failure", async (t) => {
  const closeClient = CodexAppServerClient.prototype.close;
  const close = t.mock.method(CodexAppServerClient.prototype, "close", async function (this: CodexAppServerClient) {
    await closeClient.call(this);
    throw new Error("cleanup failed");
  });
  const harness = fakeHarness("slow");
  t.after(() => harness.close());
  await harness.start(request);
  await assert.rejects(harness.close(), /cleanup failed/);
  await assert.rejects(harness.getStatus(request.runId), /not loaded/);
  close.mock.restore();
  assert.equal((await harness.start(request)).status, "running");
});

test("rejects reasoningEffort off before launching Codex", async () => {
  const harness = new CodexHarness("nonexistent-command");
  await assert.rejects(harness.start({ ...request, executionPolicy: { reasoningEffort: "off" } }), /cannot guarantee reasoningEffort "off"/);
});

test("warns about unsupported execution settings and starts the Codex turn anyway", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const harness = fakeHarness("fast");
  t.after(() => harness.close());
  await harness.start({ ...request, executionPolicy: {
    reasoningEffort: "low", maxTurns: 1, temperature: 0, contextBudget: 65_536, maxOutputTokens: 1024,
  } });
  assert.equal((await harness.waitForCompletion(request.runId)).status, "completed");
  assert.equal(warn.mock.callCount(), 1);
  const warning = String(warn.mock.calls[0]?.arguments[0]);
  for (const field of ["maxTurns", "temperature", "contextBudget", "maxOutputTokens"]) {
    assert.ok(warning.includes(field), `Warning must name ${field}`);
  }
});

test("requires the gateway key before launching Codex", async () => {
  const harness = new CodexHarness("nonexistent-command");
  delete process.env.LITELLM_MASTER_KEY;
  try {
    await assert.rejects(harness.start(request), /Set LITELLM_MASTER_KEY/);
  } finally {
    process.env.LITELLM_MASTER_KEY = mockGatewayKey;
  }
});

test("rejects configured MCP tools before starting a text-only thread", async (t) => {
  const harness = fakeHarness("mcp");
  t.after(() => harness.close());
  await assert.rejects(harness.start(request), /Disable configured Codex MCP servers/);
});

test("rejects unsupported tool permissions before launching Codex", async () => {
  const harness = new CodexHarness("nonexistent-command");
  await assert.rejects(harness.start({ ...request, toolpolicy: { capabilities: ["shell.execute"], networkAccess: false } }), /requires filesystem.read/);
});

test("passes workspace-write settings to Codex when all three capabilities are granted", async (t) => {
  const harness = fakeHarness("workspace");
  t.after(() => harness.close());
  await harness.start({ ...request, toolpolicy: {
    capabilities: ["filesystem.read", "filesystem.write", "shell.execute"], networkAccess: false,
  } });
  assert.equal((await harness.waitForCompletion(request.runId)).status, "completed");
});

test("selects Codex shell and network settings from the policy", () => {
  const textOnly = resolveCodexToolPolicy(request.toolpolicy, process.cwd());
  assert.ok(textOnly.appServerArgs.includes("--disable"));
  assert.equal(textOnly.appServerArgs[textOnly.appServerArgs.indexOf("shell_tool") - 1], "--disable");
  const shell = resolveCodexToolPolicy({ capabilities: ["filesystem.read", "shell.execute"], networkAccess: true }, process.cwd());
  assert.equal(shell.appServerArgs[shell.appServerArgs.indexOf("shell_tool") - 1], "--enable");
  assert.deepEqual(shell.turn.sandboxPolicy, { type: "readOnly", networkAccess: true });
  assert.ok(shell.appServerArgs.includes('shell_environment_policy.exclude=["LITELLM_MASTER_KEY"]'));
});

test("rejects policies that Codex cannot enforce", () => {
  assert.throws(() => resolveCodexToolPolicy({ ...request.toolpolicy, allowedPaths: [] }, process.cwd()), /path allowlists/);
  assert.throws(() => resolveCodexToolPolicy({ ...request.toolpolicy, approvalRequired: ["shell.execute"] }, process.cwd()), /interactive approvals/);
  assert.throws(() => resolveCodexToolPolicy({ ...request.toolpolicy, capabilities: ["filesystem.write"] }, process.cwd()), /requires shell.execute/);
  assert.throws(() => resolveCodexToolPolicy({ ...request.toolpolicy, networkAccess: true }, process.cwd()), /requires shell.execute/);
});
