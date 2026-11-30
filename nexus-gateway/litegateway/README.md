# LiteGateway

LiteGateway runs the [LiteLLM proxy](https://docs.litellm.ai/) for Agneya. Clients call one OpenAI-compatible endpoint using public model names. The proxy selects a provider, handles configured failovers, and can send traces to Langfuse.

## Quickstart

Install [uv](https://docs.astral.sh/uv/getting-started/installation/). Run these commands from `nexus-gateway/litegateway/`, which has its own `uv.lock`:

```sh
uv python install 3.14
uv sync --locked
cp -n .env.example .env
chmod 600 .env
```

Edit `.env` and replace the `LITELLM_MASTER_KEY` placeholder with `sk-` followed by the output of `openssl rand -hex 32`. Set `OPENROUTER_API_KEY` to your own key for the chat smoke test below. Fill in `DEEPINFRA_API_KEY` and `QWENCLOUD_API_KEY` only if you use those deployments, including as backups. Leave unused provider variables unset rather than keeping placeholder values. Never commit `.env`.

The checked-in config enables Langfuse callbacks. If you're not setting up [tracing](#langfuse-tracing), copy `config.yaml` to `config.local.yaml` and remove the `success_callback` and `failure_callback` lines from the copy. Use that file in place of `config.yaml` in the start command and keep the copy out of commits.

```sh
uv run --locked --env-file .env litellm \
  --config config.yaml --host 127.0.0.1 --port 4000
```

In another terminal, from the same directory, list the available model groups:

```sh
uv run --locked --env-file .env sh -c '
  curl -fsS -H "Authorization: Bearer $LITELLM_MASTER_KEY" \
    http://127.0.0.1:4000/v1/models
'
```

Then test a real completion. This sends a request to a hosted provider and may incur a small charge:

```sh
uv run --locked --env-file .env sh -c '
  curl --fail-with-body -sS http://127.0.0.1:4000/v1/chat/completions \
    -H "Authorization: Bearer $LITELLM_MASTER_KEY" \
    -H "Content-Type: application/json" --data-binary @-
' <<'JSON'
{"model":"inkling-2-small","messages":[{"role":"user","content":"Say hello in one sentence."}]}
JSON
```

A successful `/v1/models` call verifies proxy connectivity and authentication, not upstream credentials or model availability. Use `http://127.0.0.1:4000/v1` as the client base URL and the **proxy master key**, not a provider key, for authentication. A plain `curl` command does not read `.env`.

## Model groups and API routes

Use `model_name` as the client-facing name. Deployments with the same name form a group; lower `litellm_params.order` values are preferred. `model_info.id` identifies an individual deployment for debugging; it is not the public model name. See [config.yaml](config.yaml) for exact upstream model IDs, priorities, and deployment IDs.

| Public model | Provider priority | API |
| --- | --- | --- |
| `gpt-6.2-sol` | ChatGPT/Codex → OpenRouter | `/v1/responses` |
| `claude-opus-5`, `deepseek-v4-pro`, `glm-5.3`, `inkling-2-small`, `deepseek-v4.1-flash`, `kimi-k3.1-pro` | OpenRouter → DeepInfra | `/v1/chat/completions` |
| `qwen3.8-flash`, `qwen3.8-max` | Qwen Cloud → OpenRouter → DeepInfra | `/v1/chat/completions` |
| `kimi-k2.7-code`, `gemini-3.8-flash`, `gemini-4-neon` | OpenRouter | `/v1/chat/completions` |
| `jev` | OpenRouter | `/v1/decisions` (`mode: decisions`) |
| `inkling-2-mini-speed`, `inkling-2-mini-quality` | Local MTPLX | `/v1/chat/completions` |

The primary `gpt-6.2-sol` deployment requires a separate interactive ChatGPT device-code login. It isn't needed for the OpenRouter chat smoke test:

```sh
uv run --locked --env-file .env python -c 'from litellm.llms.chatgpt.authenticator import Authenticator; Authenticator().get_access_token()'
```

Complete the browser sign-in when prompted. Don't share the device code or the resulting auth file.

### Retries and failover

- `router_settings` configures two retries, a fallback depth limit of three, a 120-second timeout, and a default parallel-request limit of three. These do not guarantee that every failure is retried or that the entire client request finishes within 120 seconds.
- The router can move between providers in a group before following `router_settings.fallbacks` to a different model. Chains can be nested; already-attempted targets are skipped. When no eligible attempt succeeds, the caller receives an error.
- Deployments can be skipped during their configured 60-second cooldown. `allowed_fails: 3` sets the tolerance for counted failures; not every error counts the same way. Use the deployment ID when investigating logs or traces.

### Optional local models

On a compatible Apple Silicon Mac, start MTPLX with the speed model ID `inkling-2-mini-speed` at `127.0.0.1:8001` and the quality model ID `inkling-2-mini-quality` at `127.0.0.1:8000`. To have both available, run one server per model. Each local deployment is configured for one parallel request. Speed can fall back to Quality; neither is a backup for a hosted group.

## Langfuse tracing

With the checked-in callbacks enabled, LiteGateway sends successful and failed model-call telemetry to Langfuse. Use an existing Langfuse project or [run Langfuse locally with Docker Compose](https://langfuse.com/self-hosting/deployment/docker-compose) using OrbStack or another Docker runtime. Docker isn't required for LiteGateway itself or when using an existing Langfuse instance. The Langfuse Python SDK is already included in the locked dependencies.

Set `LANGFUSE_HOST` (e.g. `http://localhost:3000` for a local instance), `LANGFUSE_PUBLIC_KEY`, and `LANGFUSE_SECRET_KEY` in `.env` using the project API key pair. Restart the proxy, run the chat smoke test, then look for the trace in the Langfuse project. If the completion succeeds but no trace appears, check the proxy terminal for export errors and verify the host and keys point to the same project.

**Privacy:** `turn_off_message_logging: false` currently permits prompt and response content in traces. Set it to `true` before tracing requests containing private code or user data. Request metadata may still be recorded.

The `litellm` CLI runs the proxy; `src/litegateway/` is a package stub, not a second gateway implementation.
