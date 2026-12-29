import type { AgentRun } from "@agneya/harness";
import type { AgentExecutionRequest } from "./types.js";
import { createHarness } from "./harness-factory.js";

export class AgentRunner{

  async execute(
    input: AgentExecutionRequest
  ): Promise<AgentRun> {
    const harness = createHarness(input.harness);

    try {
      const run = await harness.start(input.request);

      switch (run.status) {
        case "canceled":
        case "completed":
        case "failed":
        case "interrupted":
          return run;

        case "pending":
        case "running":
          return await harness.waitForCompletion(run.runId);
      }
    }
    finally {
      await harness.close();
    }
  }
}
