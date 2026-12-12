# Agneya Harness

`@agneya/harness` is one private TypeScript workspace package. Pi Durable and Codex are internal modules, not separate npm packages.

- `src/pi-durable/` — Pi Durable adapter with SQLite-backed runs.
- `src/codex/` — Codex App Server adapter over stdio.
- `src/index.ts` — reserved for the package's public API.

Pi Durable stores each run in `./sessions/session_<runId>.sqlite`, relative to the process working directory. After a restart, use the same working directory and run ID to reopen a saved run. Keep one active owner per run: do not open the same session for writing from two instances or processes. Session files can contain prompts and responses; do not commit them.

- `start()` saves the run's tool policy next to the database (`.sqlite.policy.json`). Keep both files in a trusted directory. A fresh instance refuses to reopen a session with no valid policy, including older sessions without a policy file.
- `start()` and `resume()` return the current state without waiting for the run to finish.
- `getStatus()` reads the status of a run already loaded in the instance.
- `waitForCompletion()` waits for a final outcome, including failure or cancellation. If needed, it reopens the saved run and continues it without submitting the task again.
- `stop()` requests cancellation; it leaves a run that has already finished unchanged.

From the repository root, run `pnpm --filter @agneya/harness typecheck`.

## Codex App Server

`CodexHarness` runs one ephemeral turn per instance. Install the `codex` CLI, start [LiteGateway](../nexus-gateway/litegateway/README.md#quickstart) at `http://127.0.0.1:4000`, and load its `LITELLM_MASTER_KEY` into the Agneya process (for example, with Node's `--env-file`). The adapter configures Codex to use the gateway's Responses API. Set `request.model` to a public Responses model group such as `gpt-6.2-sol`; a Chat Completions-only model will not work. The adapter does not require `codex login` or `OPENAI_API_KEY`. Gateway upstream credentials are still configured separately. Use a trusted working directory.

Codex maps Agneya's tool policy to shell flags and sandbox settings:

| Capabilities | Codex settings |
| --- | --- |
| None | Shell disabled; read-only sandbox; no tool network access |
| `filesystem.read` + `shell.execute` | Shell enabled; read-only sandbox |
| `filesystem.read` + `filesystem.write` + `shell.execute` | Shell enabled; workspace-write sandbox |

When the shell is enabled, `networkAccess` sets its sandbox network policy. Codex's read-only sandbox does not limit reads to the working directory. The adapter rejects path allowlists, approval requirements, unsupported capability combinations, and enabled MCP servers instead of ignoring them. Use a trusted working directory; this is not a general-purpose sandbox for untrusted projects.

`resume()` returns the state of a run still loaded in the same instance; it does not recover runs after a restart. Call `close()` to release the child process.

### Execution policy

Both adapters validate `request.executionPolicy` before starting work.

- **Codex:** Sends an explicit `reasoningEffort` (for example, `low`) with `turn/start`. It rejects `off`: leaving effort unset would let the upstream model choose a default, and the gateway's GPT-6.2 Sol route does not accept `none`. Codex logs a warning and ignores `maxTurns`, `maxOutputTokens`, `contextBudget`, and `temperature`. Do not rely on those values as limits for Codex runs.
- **Pi Durable:** Sets the conversation's `thinkingLevel` and optional `maxTurns`. Pi counts tool rounds, not API requests; the round that reaches the limit can still run its tools. The conversation stores these settings for resume. Pi rejects levels it would otherwise substitute. A Pi thinking level is a request to the model, not a guarantee about hidden reasoning at the gateway.
- **Unsupported in Pi Durable:** `maxOutputTokens`, `contextBudget`, and `temperature` still cause an error.

### Codex tests

From the repo root, run the offline lifecycle and policy tests. They use a fake App Server and do not need credentials or a model:

```sh
pnpm --filter @agneya/harness test:harness:codex
```

The suite checks behavior shared with Pi Durable. It also records the current differences: Codex rejects a second `start()` even with the same ID, and does not recover an unloaded run from storage.

The live tests are separate and opt-in. Start LiteGateway before running either test:

```sh
pnpm --filter @agneya/harness test:harness:codex:local
pnpm --filter @agneya/harness test:harness:codex:hosted
```

The local tests require MTPLX Quality on port `8000`. They use the `inkling-2-mini-quality` route, which has no hosted fallback in the checked-in config. One checks file creation in a temporary workspace. The other asks Codex to implement a calculator and independently reruns the generated tests in a separate Node process with no inherited credentials and limited permissions. The hosted test sends one prompt to `gpt-6.2-sol` and may incur a charge. It checks the gateway route, not which upstream deployment served it.

## Nexus Gateway provider smoke test

Start [LiteGateway](../nexus-gateway/litegateway/README.md#quickstart). Then run this from the repository root with Node.js 22.18 or newer:

```sh
pnpm --filter @agneya/harness test:gateway
```

This runs the catalog and API-mapping checks without starting Pi Durable or sending a model prompt. The script loads LiteGateway’s `.env` if it exists. Set `LITELLM_MASTER_KEY` in your environment if you do not use that file. The script excludes inference tests, which send live requests and may incur charges.
