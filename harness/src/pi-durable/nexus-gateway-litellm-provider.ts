import { createProvider, type CreateProviderOptions, type Provider, type RefreshModelsContext } from "@earendil-works/pi-ai/models";
import {
  openAICompletionsApi,
} from "@earendil-works/pi-ai/api/openai-completions.lazy";

import {
  openAIResponsesApi,
} from "@earendil-works/pi-ai/api/openai-responses.lazy";

type GatewayApi = "openai-completions" | "openai-responses";
type GatewayModel = ReturnType<Provider<GatewayApi>["getModels"]>[number];
type GatewayApiKeyAuth = NonNullable<CreateProviderOptions<GatewayApi>["auth"]["apiKey"]>;
type GatewayAuthInput = Parameters<GatewayApiKeyAuth["resolve"]>[0];

type ModelGroupInfo = {
  model_group: string;
  mode?: string | null;
  max_input_tokens?: number | null;
  max_output_tokens?: number | null;
  input_cost_per_token?: number | null;
  output_cost_per_token?: number | null;
  supports_vision?: boolean | null;
  supports_reasoning?: boolean | null;
  cache_read_input_token_cost?: number | null;
  cache_creation_input_token_cost?: number | null;
};

export function nexusGateWayLiteProvider() {
  const gatewayUrl = "http://127.0.0.1:4000";
  const baseUrl = `${gatewayUrl}/v1`;
  const providerId = "nexus-gateway-liteLLM";

  return createProvider<GatewayApi>({
    name: "Nexus Gateway LiteLLM",
    id: providerId,
    baseUrl,
    auth: {
      apiKey: {
        name: "Nexus Gateway API key",
        async resolve({ ctx, credential, signal }: GatewayAuthInput) {
          signal.throwIfAborted();
          if (credential?.key) {
            return { auth: { apiKey: credential.key }, env: credential.env, source: "stored credential" };
          }
          const apiKey = await ctx.env("LITELLM_MASTER_KEY");
          signal.throwIfAborted();
          return apiKey ? { auth: { apiKey }, source: "LITELLM_MASTER_KEY" } : undefined;
        },
      },
    },
    api: {
      "openai-completions": openAICompletionsApi(),
      "openai-responses": openAIResponsesApi(),
    },
    models: [],
    async fetchModels({ credential, signal }: RefreshModelsContext) {
      const key = credential?.type === "api_key"
        ? credential.key ?? process.env.LITELLM_MASTER_KEY
        : process.env.LITELLM_MASTER_KEY;
      if (!key) {
        throw new Error("No API key found");
      }

      const response = await fetch(`${gatewayUrl}/model_group/info`, {
        headers: { Authorization: `Bearer ${key}` },
        signal,
      });

      if (!response.ok) {
        throw new Error(`Failed to fetch models: HTTP ${response.status}`);
      }

      return toPiModels(await response.json(), providerId, baseUrl);
    }
  });
}

function toPiModels(
  payload: { data: ModelGroupInfo[] },
  provider: string,
  baseUrl: string,
): GatewayModel[] {
  if (!Array.isArray(payload?.data)) {
    throw new Error("LiteGateway model-group response is missing its data array");
  }

  const models: GatewayModel[] = [];
  for (const group of payload.data) {
    if (typeof group?.model_group !== "string" || !group.model_group) continue;
    // Some chat groups in LiteGateway do not report a mode.
    if (group.model_group === "jev" ||
        (group.mode != null && group.mode !== "chat" && group.mode !== "responses")) continue;

    const contextWindow = group.max_input_tokens;
    const maxTokens = group.max_output_tokens;

    if (!contextWindow || !maxTokens || contextWindow <= 0 || maxTokens <= 0) {
      console.warn(`Skipping liteGateway model ${group.model_group} is missing token limits`);
      continue;
    }

    models.push({
      id: group.model_group,
      name: group.model_group,
      provider,
      baseUrl,
      api: group.mode === "responses" ? "openai-responses" : "openai-completions",
      reasoning: group.supports_reasoning === true,
      ...(group.model_group === "gpt-6.2-sol" && group.mode === "responses"
        ? { thinkingLevelMap: { off: null } }
        : {}),
      input: group.supports_vision === true ? ["text", "image"] : ["text"],
      contextWindow,
      maxTokens,
      cost: {
        input: (group.input_cost_per_token ?? 0) * 1_000_000,
        output: (group.output_cost_per_token ?? 0) * 1_000_000,
        cacheRead: (group.cache_read_input_token_cost ?? 0) * 1_000_000,
        cacheWrite: (group.cache_creation_input_token_cost ?? 0) * 1_000_000,
      },
    });
  }
  return models;
}
