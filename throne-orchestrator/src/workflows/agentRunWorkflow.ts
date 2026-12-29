import { DBOS } from "@dbos-inc/dbos-sdk";
import type { AgentExecutionRequest } from "../agents/types.js";
import type { AgentRun } from "@agneya/harness";
import { AgentRunner } from "../agents/agent-runner.js";

export class AgentRunWorkflow
{

  @DBOS.step()
  static async agentExecutionStep(
    runner: AgentRunner,
    request: AgentExecutionRequest
  ): Promise<AgentRun> {
    return await runner.execute(request);
  }


  @DBOS.workflow()
  static async workflow(
    input: AgentExecutionRequest
  ): Promise<AgentRun> {

    const runner = new AgentRunner();
    const { harness, request } = input;

    await DBOS.setEvent("progress", {
      runId: request.runId,
      agentId: request.agentId,
      model: request.model,
      harness,
      phase: "executing"
    });

    const result = await AgentRunWorkflow.agentExecutionStep(runner, input);

    await DBOS.setEvent("progress", {
      runId: request.runId,
      agentId: request.agentId,
      model: request.model,
      harness,
      phase: "finished"
    });

    return result;

  }

}
