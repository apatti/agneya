# Throne Orchestrator

## Architecture workflow smoke test

Start a local PostgreSQL instance for DBOS. Copy `.env.example` to `.env` and set `DBOS_SYSTEM_DATABASE_URL` to the database connection URL, or set the variable in your shell. If you use the separate Agneya Postgres container, connect to its published host port `5433`. Do not commit `.env`.

From the repository root:

```sh
pnpm --filter @agneya/throne-orchestrator smoke:architecture
```

This compiles TypeScript into `dist/` (including the DBOS decorators), loads `.env` if it exists, and runs the workflow. Expect `Step one completed!` followed by `Step two completed!`. The smoke test writes workflow records to the configured DBOS database and then shuts DBOS down.

To compile without connecting to the database, run `pnpm --filter @agneya/throne-orchestrator build`.

## Agent run workflow integration test

Start Postgres and LiteGateway. Set `DBOS_SYSTEM_DATABASE_URL` in `throne-orchestrator/.env` or in your shell. The test uses `LITELLM_MASTER_KEY` from the environment if set; otherwise it reads just that key from `nexus-gateway/litegateway/.env`. From the repository root:

```sh
pnpm --filter @agneya/throne-orchestrator test:agent-run
```

This is an opt-in live test: it starts DBOS and Pi Durable, asks the hosted `glm-5.4` gateway route for a Redis rate limiter design, and checks the result and final progress event. It prints the workflow ID for inspection in PostgreSQL. It may incur hosted model charges and leaves workflow records in the configured database. Running the test file without `AGNEYA_AGENT_RUN_SMOKE=1` skips it.

## Git worktrees

`src/utils/gitmanager.ts` manages worktrees in a trusted local Git repository. Construct `GitManager` with a checkout in that repository, then explicitly select the merge target:

```ts
const git = new GitManager("/path/to/repo");
const worktree = await git.createWorktree("../task-checkout", "task/123", "main");
// Make the task's changes in worktree.path.
await git.commitWorktree(worktree, "Implement task 123");
await git.rebaseWorktree(worktree, "main");
await git.mergeWorktree(worktree, { kind: "branch", path: "/path/to/repo", branch: "main" });
```

`commitWorktree()` stages all changes in the linked checkout. `mergeWorktree(source, target)` merges into the target checkout and returns its new HEAD. The target can be the primary checkout or another linked worktree in the same repository. Branch worktrees must be on the specified branches. A detached worktree is pinned to a commit and may be a merge source, not a merge target. Rebase and merge refuse dirty checkouts and leave conflicts for the caller to resolve or abort. Serialize operations on the same checkout. The helper does not fetch, push, or delete branches.

Run the Git tests against temporary repositories with `pnpm --filter @agneya/throne-orchestrator test:gitmanager`.
