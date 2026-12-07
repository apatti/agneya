# Agneya Harness

`@agneya/harness` is one private TypeScript workspace package. Pi Durable and Codex are internal modules, not separate npm packages.

- `src/pi-durable/` — Pi Durable adapter with SQLite-backed runs.
- `src/codex/` — Codex module scaffold.
- `src/index.ts` — reserved for the package's public API.

Pi Durable stores each run in `./sessions/session_<runId>.sqlite`, relative to the process working directory. After a restart, use the same working directory and run ID to reopen a saved run. Keep one active owner per run: do not open the same session for writing from two instances or processes. Session files can contain prompts and responses; do not commit them.

- `start()` saves the run's tool policy next to the database (`.sqlite.policy.json`). Keep both files in a trusted directory. A fresh instance refuses to reopen a session with no valid policy, including older sessions without a policy file.
- `start()` and `resume()` return the current state without waiting for the run to finish.
- `getStatus()` reads the status of a run already loaded in the instance.
- `waitForCompletion()` waits for a final outcome, including failure or cancellation. If needed, it reopens the saved run and continues it without submitting the task again.
- `stop()` requests cancellation; it leaves a run that has already finished unchanged.

From the repository root, run `pnpm --filter @agneya/harness typecheck`.

## Nexus Gateway provider smoke test

Start [LiteGateway](../nexus-gateway/litegateway/README.md#quickstart). Then run this from the repository root with Node.js 22.18 or newer:

```sh
pnpm --filter @agneya/harness test:gateway
```

This runs the catalog and API-mapping checks without starting Pi Durable or sending a model prompt. The script loads LiteGateway’s `.env` if it exists. Set `LITELLM_MASTER_KEY` in your environment if you do not use that file. The script excludes inference tests, which send live requests and may incur charges.
