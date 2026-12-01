# Agneya

Autonomous software engineering platform.

| Package | Language | Workspace |
| --- | --- | --- |
| `nexus-gateway/` | Python 3.14 | uv |
| `cockpit/` | TypeScript | pnpm |
| [`harness/`](harness/README.md) | TypeScript | pnpm |
| `throne-orchestrator/` | TypeScript | pnpm |

## Local setup

Install uv, Python 3.14, Node.js, and the pnpm version pinned in `package.json`. From the repository root:

```sh
uv sync --locked --package nexus-gateway
pnpm install --frozen-lockfile
pnpm typecheck
```

To check just one TypeScript package, run `pnpm --filter @agneya/harness typecheck`. The same command works with `@agneya/cockpit` or `@agneya/throne-orchestrator`.

The two workspaces share a repository but resolve dependencies separately. Commit changes to `uv.lock` or `pnpm-lock.yaml` alongside dependency changes. The TypeScript packages are scaffolds only: they have no runtime entry points or framework dependencies yet.
