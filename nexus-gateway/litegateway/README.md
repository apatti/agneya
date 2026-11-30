# Litegateway

A [LiteLLM](https://github.com/BerriAI/litellm) proxy that fronts the models used by the Agneya platform. It provides a single OpenAI-compatible endpoint with per-model routing, ordered deployment fallbacks, and Langfuse-based observability.

## What it does

- **Single OpenAI-compatible entry point** — clients call the proxy with a model name; you never hardcode a provider.
- **Cross-provider deployments** — each public model name maps to one or more "deployments" (e.g. OpenRouter vs DeepInfra vs QwenCloud). Lower `order` wins; higher-order deployments are used as fallbacks.
- **Chained failover** — `router_settings.fallbacks` defines cross-model backups. LiteLLM follows nested chains and skips targets already tried for a request.
- **Health-based cooldown** — after `allowed_fails` counted failures inside the window, a deployment cools down for `cooldown_time` seconds before being retried.
- **Decision Model for jev** — `jev` is registered with `mode: decisions`, not as a standard text-generation chat model.
- **Langfuse tracing** — successful and failed calls are sent to Langfuse via `success_callback` / `failure_callback`.

## Setup

Requires Python 3.14 and `uv`. From this directory:

```sh
uv sync --locked
```

Copy the example env file and fill in real values:

```sh
cp .env.example .env
```

`.env` is git-ignored and must never be committed. It needs:

- `LITELLM_MASTER_KEY` — proxy authentication key (a unique `sk-...` value).
- Provider keys — `OPENROUTER_API_KEY`, `DEEPINFRA_API_KEY`, `QWENCLOUD_API_KEY`.
- Langfuse — `LANGFUSE_HOST`, `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`.

## Running

```sh
uv run litellm --config config.yaml --host 0.0.0.0 --port 4000
```

The proxy exposes the OpenAI-compatible API under `/v1`. Point clients at `http://<host>:4000/v1` with `Authorization: Bearer $LITELLM_MASTER_KEY`.

## How the config works

`config.yaml` is the single source of truth for the model surface.

- **`model_list`** — each entry is a `model_name` (the public name clients use) plus `litellm_params` (the actual provider model and credentials) and a `model_info` block (a stable, unique `id` and optional `mode`).
  - Deployments sharing a `model_name` form a group. `order` lower = preferred. Omitting `order` treats the deployment as part of the default fallback order.
  - `api_key: os.environ/<NAME>` reads the key from the environment, so no secrets live in this file.
  - `mode: responses` (for the `gpt-6.2-sol` group) selects the Responses API instead of chat completions.
- **`router_settings`** — controls retries, timeout, parallel request limits, pre-call checks, the routing strategy (`simple-shuffle`), cooldown behavior, and the chained `fallbacks` map.
- **Local (loopback) models** — `inkling-2-mini-speed` and `inkling-2-mini-quality` are served by MTPLX on `127.0.0.1:8001` and `127.0.0.1:8000` respectively. These are loopback-only deployments; they are not reachable from outside the machine and are excluded from the hosted-provider fallback chains.

## Model groups

| Public model | Deployments (order) |
| --- | --- |
| `gpt-6.2-sol` | `chatgpt/gpt-6.2-sol` (1), `openrouter/openai/gpt-6.2-sol` (2) — mode: responses |
| `claude-opus-5` | `openrouter/anthropic/claude-opus-5` (1), `deepinfra/anthropic/claude-opus-5` (2) |
| `deepseek-v4-pro` | `openrouter/deepseek/deepseek-v4-pro` (1), `deepinfra/deepseek-ai/DeepSeek-V4-Pro` (2) |
| `glm-5.3` | `openrouter/z-ai/glm-5.3` (1), `deepinfra/zai-org/GLM-5.3` (2) |
| `inkling-2-small` | `openrouter/thinkingmachines/inkling-2-small` (1), `deepinfra/thinkingmachines/Inkling-2-Small` (2) |
| `deepseek-v4.1-flash` | `openrouter/deepseek/deepseek-v4.1-flash` (1), `deepinfra/deepseek-ai/DeepSeek-V4.1-Flash` (2) |
| `kimi-k2.7-code` | `openrouter/moonshotai/kimi-k2.7-code` |
| `kimi-k3.1-pro` | `openrouter/moonshotai/kimi-k3.1-pro` (1), `deepinfra/moonshotai/Kimi-K3.1-Pro` (2) |
| `qwen3.8-flash` | `qwencloud/qwen3.8-flash` (1), `openrouter/qwen/qwen3.8-flash` (2), `deepinfra/Qwen/Qwen3.8-Flash` (3) |
| `qwen3.8-max` | `qwencloud/qwen3.8-max` (1), `openrouter/qwen/qwen3.8-max-0902` (2), `deepinfra/Qwen/Qwen3.8-Max` (3) |
| `jev` | `openrouter/~typesafe/jev-latest` — `mode: decisions` |
| `gemini-3.8-flash` | `openrouter/google/gemini-3.8-flash` |
| `gemini-4-neon` | `openrouter/google/gemini-4-neon` — mode: chat |
| `inkling-2-mini-speed` | MTPLX loopback `127.0.0.1:8001` |
| `inkling-2-mini-quality` | MTPLX loopback `127.0.0.1:8000` |

## Failure modes to watch

- **All deployments in a group fail** — the request is not retried; the caller sees an error. Check `router_settings.fallbacks` to confirm the chain is defined.
- **Cooldown after repeated failures** — a deployment is skipped for `cooldown_time` seconds after `allowed_fails` counted failures. Check Langfuse traces for the failure reason.
- **Loopback models unavailable** — the MTPLX endpoints are local; if the local server is down, those models fail. They are not part of the hosted fallback chains, so they won't be used as backups.

## Known limitations

- `litegateway` itself is a stub package (`src/litegateway/__init__.py`); the proxy runs through the `litellm` CLI, not through this package.
- No automated tests yet.
