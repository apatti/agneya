import { DBOS } from "@dbos-inc/dbos-sdk";
import { sleepConfig } from "@dbos-inc/dbos-sdk/internal/utils";

export class TestWorkflow {
  @DBOS.step()
  static async stepOne(input: number) {
    console.log("stepOne", input);
    return input + 1;
  }

  @DBOS.step()
  static async stepTwo(input: number) {
    console.log("stepTwo", input);
    return input + 1;
  }

  // Call steps from workflows
  @DBOS.workflow()
  static async exampleWorkflow(input: number) {
    input = await TestWorkflow.stepOne(input);
    console.log("stepOne output", input);
    await DBOS.sleepSeconds(30);
    input = await TestWorkflow.stepTwo(input);
    console.log("stepTwo output", input);
    return input;
  }
}
