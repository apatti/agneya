import assert from "node:assert/strict";
import { createModels, type Models } from "@earendil-works/pi-ai/models";
import { nexusGateWayLiteProvider } from "../src/pi-durable/nexus-gateway-litellm-provider.ts";

import { test, before } from "node:test";


const models = createModels();
const provider = nexusGateWayLiteProvider();
type Completion = Awaited<ReturnType<Models["completeSimple"]>>;
type CompletionPart = Completion["content"][number];

function hasNonEmptyText(part: CompletionPart): boolean {
  return part.type === "text" && part.text.trim().length > 0;
}

before(async () => {
  models.setProvider(provider);
  await models.refresh();
});

test("discovers gateway models", () => {
  const discovered = models.getModels().filter(
    model => model.provider === provider.id
  );

  console.table(
    discovered.map(model => ({
      id: model.id,
      api: model.api,
      reasoning: model.reasoning,
      contextWindow: model.contextWindow,
      maxTokens: model.maxTokens,
    }))
  );

  assert.ok(discovered.length > 0);
});

test("excludes decision models", () => {
  const model = models.getModel(provider.id, "jev");

  assert.ok(!model);
});

test("discovers Chat Completions model", () => {
  const model = models.getModel(
    provider.id,
    "glm-5.3"
  );

  assert.ok(model);
  assert.equal(model.api, "openai-completions");
  assert.ok(model.contextWindow > 0);
  assert.ok(model.maxTokens > 0);
});

test("discovers Responses API model", () => {
  const model = models.getModel(
    provider.id,
    "gpt-6.2-sol"
  );

  assert.ok(model);
  assert.equal(model.api, "openai-responses");
  assert.equal(model.thinkingLevelMap?.off, null);
});

test("Chat Completions inference", async () => {
  const model = models.getModel(
    provider.id,
    "glm-5.3"
  );

  assert.ok(model);

  const response: Completion = await models.completeSimple(
    model,
    {
      messages: [{
        role: "user",
        content: "What is 2 + 2? Answer briefly.",
        timestamp: Date.now(),
      }],
    },
    {
      maxTokens: 1024,
    }
  );

  console.dir(response, { depth: null });

  assert.notEqual(response.stopReason, "error");
  assert.notEqual(response.stopReason, "aborted");

  assert.ok(response.content.some(hasNonEmptyText));
});

test("inference through local model", async () => {
  const model = models.getModel(provider.id, "inkling-2-mini-quality");
  assert.ok(model, "inkling-2-mini-quality is missing from gateway discovery");

  const response: Completion = await models.completeSimple(
    model,
    {
      messages: [{
        role: "user",
        content: "What is 2 + 2? Answer briefly.",
        timestamp: Date.now(),
      }],
    },
    { maxTokens: 1024, signal: AbortSignal.timeout(60_000) },
  );

  console.dir(response, { depth: null });
  assert.notEqual(response.stopReason, "error", response.errorMessage);
  assert.notEqual(response.stopReason, "aborted");
  assert.ok(response.content.some(hasNonEmptyText));
});

test("tool calling through local model", async () => {
  const model = models.getModel(
    provider.id,
    "inkling-2-mini-quality"
  );

  assert.ok(model);

  const response = await models.completeSimple(
    model,
    {
      messages: [
        {
          role: "user",
          content:
            "Use the get_weather tool to get the weather in Fremont.",
          timestamp: Date.now(),
        },
      ],
      tools: [
        {
          name: "get_weather",
          description: "Get the weather for a city",
          parameters: {
            type: "object",
            properties: {
              city: {
                type: "string",
                description: "City name",
              },
            },
            required: ["city"],
          },
        },
      ],
    },
    {
      maxTokens: 2048,
    }
  );

  console.dir(response, { depth: null });

  assert.notEqual(
    response.stopReason,
    "error",
    response.errorMessage
  );

  const toolCall = response.content.find(
    part => part.type === "toolCall"
  );

  assert.ok(toolCall, "Expected a tool call");
  assert.equal(toolCall.name, "get_weather");
  assert.equal(toolCall.arguments.city, "Fremont");
});

import type { Context } from "@earendil-works/pi-ai";

test("multi-turn tool execution through local model", async () => {
  const model = models.getModel(
    provider.id,
    "inkling-2-mini-quality"
  );

  assert.ok(model);

  const context: Context = {
    messages: [
      {
        role: "user",
        content:
          "Use get_weather to get the temperature in Fremont.",
        timestamp: Date.now(),
      },
    ],
    tools: [
      {
        name: "get_weather",
        description: "Get the weather for a city",
        parameters: {
          type: "object",
          properties: {
            city: { type: "string" },
          },
          required: ["city"],
        },
      },
    ],
  };

  // Turn 1: Generate tool call.
  const first = await models.completeSimple(
    model,
    context,
    { maxTokens: 2048 }
  );

  assert.equal(first.stopReason, "toolUse");

  const toolCall = first.content.find(
    part => part.type === "toolCall"
  );

  assert.ok(toolCall);
  assert.equal(toolCall.name, "get_weather");
  assert.equal(toolCall.arguments.city, "Fremont");

  // Preserve the entire assistant response,
  // including reasoning and tool call.
  context.messages.push(first);

  // Simulate tool execution.
  const weatherResult = {
    city: "Fremont",
    temperature: 17,
    unit: "Celsius",
    condition: "Sunny",
  };

  context.messages.push({
    role: "toolResult",
    toolCallId: toolCall.id,
    toolName: toolCall.name,
    content: [
      {
        type: "text",
        text: JSON.stringify(weatherResult),
      },
    ],
    isError: false,
    timestamp: Date.now(),
  });

  // Turn 2: Generate answer using tool result.
  const second = await models.completeSimple(
    model,
    context,
    { maxTokens: 2048 }
  );

  console.dir(second, { depth: null });

  assert.equal(
    second.stopReason,
    "stop",
    second.errorMessage
  );

  const answer = second.content
    .flatMap(part =>
      part.type === "text" ? [part.text] : []
    )
    .join("");

  assert.ok(answer.includes("17"));

  console.log("Final answer:", answer);
});

test("Responses API inference", async () => {
  const model = models.getModel(
    provider.id,
    "gpt-6.2-sol"
  );

  assert.ok(model);

  const response: Completion = await models.completeSimple(
    model,
    {
      messages: [{
        role: "user",
        content: "What is 2 + 2? Answer briefly.",
        timestamp: Date.now(),
      }],
    },
    {
      maxTokens: 1024,
    }
  );

  console.dir(response, { depth: null });

  assert.notEqual(response.stopReason, "error");
  assert.notEqual(response.stopReason, "aborted");

  assert.ok(response.content.some(hasNonEmptyText));
});

test("streaming through Chat Completions", async () => {
  const model = models.getModel(
    provider.id,
    "inkling-2-mini-quality"
  );

  assert.ok(model);

  const stream = models.streamSimple(
    model,
    {
      messages: [
        {
          role: "user",
          content: "Explain dependency injection in three sentences.",
          timestamp: Date.now(),
        },
      ],
    },
    {
      maxTokens: 2048,
    }
  );

  let text = "";
  let textDeltaCount = 0;
  let thinkingDeltaCount = 0;

  for await (const event of stream) {
    switch (event.type) {
      case "text_delta":
        text += event.delta;
        textDeltaCount++;
        process.stdout.write(event.delta);
        break;

      case "thinking_delta":
        thinkingDeltaCount++;
        break;
    }
  }

  const result = await stream.result();

  console.log("\n", {
    textDeltaCount,
    thinkingDeltaCount,
    usage: result.usage,
    stopReason: result.stopReason,
  });

  assert.equal(
    result.stopReason,
    "stop",
    result.errorMessage
  );

  assert.ok(textDeltaCount > 0);
  assert.ok(text.trim().length > 0);

  const finalText = result.content
    .flatMap(part =>
      part.type === "text" ? [part.text] : []
    )
    .join("");

  assert.equal(text, finalText);
});

test("streaming through Responses API", async () => {
  const model = models.getModel(
    provider.id,
    "gpt-6.2-sol"
  );

  assert.ok(model);

  const stream = models.streamSimple(
    model,
    {
      messages: [
        {
          role: "user",
          content: "Explain SQLite in three sentences.",
          timestamp: Date.now(),
        },
      ],
    },
    {
      maxTokens: 2048,
    }
  );

  let text = "";
  let textDeltaCount = 0;

  for await (const event of stream) {
    if (event.type === "text_delta") {
      text += event.delta;
      textDeltaCount++;
      process.stdout.write(event.delta);
    }
  }

  const result = await stream.result();

  console.log("\n", {
    textDeltaCount,
    usage: result.usage,
    stopReason: result.stopReason,
    responseId: result.responseId,
  });

  assert.equal(
    result.stopReason,
    "stop",
    result.errorMessage
  );

  assert.ok(textDeltaCount > 0);
  assert.ok(text.trim().length > 0);

  const finalText = result.content
    .flatMap(part =>
      part.type === "text" ? [part.text] : []
    )
    .join("");

  assert.equal(text, finalText);
});

test("runtime reasoning effort", async (t) => {
  const model = models.getModel(
    provider.id,
    "gpt-6.2-sol"
  );

  assert.ok(model);
  assert.equal(model.reasoning, true);

  for (const effort of ["low", "high"] as const) {
    await t.test(`reasoning effort: ${effort}`, async () => {
      const response = await models.completeSimple(
        model,
        {
          messages: [
            {
              role: "user",
              content:
                "Explain how a distributed sliding-window rate limiter works. Include concurrency considerations.",
              timestamp: Date.now(),
            },
          ],
        },
        {
          reasoning: effort,
          maxTokens: 8192,
        }
      );

      console.dir({
        effort,
        stopReason: response.stopReason,
        durationMs: response.durationMs,
        usage: response.usage,
        responseId: response.responseId,
        responseModel: response.responseModel,
        content: response.content,
      }, { depth: null });

      assert.equal(
        response.stopReason,
        "stop",
        response.errorMessage
      );

      assert.ok(
        response.content.some(
          part =>
            part.type === "text" &&
            part.text.trim().length > 0
        )
      );
    });
  }
});

test("multi-turn tool execution through Responses API", async () => {
  const model = models.getModel(
    provider.id,
    "gpt-6.2-sol"
  );

  assert.ok(model);

  const context: Context = {
    messages: [
      {
        role: "user",
        content:
          "Use the get_build_status tool to check the build status of agneya. Report the build ID and status.",
        timestamp: Date.now(),
      },
    ],
    tools: [
      {
        name: "get_build_status",
        description:
          "Get the latest build status for a software project.",
        parameters: {
          type: "object",
          properties: {
            project: {
              type: "string",
              description: "Project name",
            },
          },
          required: ["project"],
          additionalProperties: false,
        },
      },
    ],
  };

  // Turn 1: Request a tool call.
  const first = await models.completeSimple(
    model,
    context,
    {
      maxTokens: 4096,
    }
  );

  console.dir(first, { depth: null });

  assert.equal(
    first.stopReason,
    "toolUse",
    first.errorMessage
  );

  const toolCall = first.content.find(
    part => part.type === "toolCall"
  );

  assert.ok(toolCall);
  assert.equal(toolCall.name, "get_build_status");
  assert.equal(toolCall.arguments.project, "agneya");

  // Preserve the entire assistant response.
  context.messages.push(first);

  // Simulate a deterministic tool result.
  const buildResult = {
    project: "agneya",
    buildId: "BUILD-8472",
    status: "passed",
    testsPassed: 42,
    testsFailed: 0,
  };

  context.messages.push({
    role: "toolResult",
    toolCallId: toolCall.id,
    toolName: toolCall.name,
    content: [
      {
        type: "text",
        text: JSON.stringify(buildResult),
      },
    ],
    isError: false,
    timestamp: Date.now(),
  });

  // Turn 2: Consume the tool result.
  const second = await models.completeSimple(
    model,
    context,
    {
      maxTokens: 4096,
    }
  );

  console.dir(second, { depth: null });

  assert.equal(
    second.stopReason,
    "stop",
    second.errorMessage
  );

  const answer = second.content
    .flatMap(part =>
      part.type === "text" ? [part.text] : []
    )
    .join("");

  assert.ok(answer.includes("BUILD-8472"));
  assert.match(answer, /\bpassed\b/i);

  console.log("Final answer:", answer);
});
