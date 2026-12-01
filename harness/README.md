# Agneya Harness

`@agneya/harness` is one private TypeScript workspace package. Pi Durable and Codex are internal modules, not separate npm packages.

- `src/pi-durable/` — Pi Durable module scaffold.
- `src/codex/` — Codex module scaffold.
- `src/index.ts` — reserved for the package's public API.

The runtime integrations and shared contract are not defined yet. Add tests under `tests/` when there is behavior to verify.

From the repository root, run `pnpm --filter @agneya/harness typecheck`.
