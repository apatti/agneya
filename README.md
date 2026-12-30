# Agneya

Autonomous software engineering platform.

| Package | Language | Workspace |
| --- | --- | --- |
| `cockpit/` | TypeScript | pnpm |
| [`throne-orchestrator/`](throne-orchestrator/README.md) | TypeScript | pnpm |

## Local setup

Check out [Sutra](https://github.com/apatti/sutra) alongside this repository as
`../sutra`. Install its dependencies first with `pnpm install --frozen-lockfile`
in Sutra. The orchestrator links directly to its TypeScript harness.
Use Node 24 and the pinned pnpm version. Run `pnpm install --frozen-lockfile`
and `pnpm typecheck` here. For live tests start LiteGateway in Sutra and
follow [the orchestrator instructions](throne-orchestrator/README.md).
