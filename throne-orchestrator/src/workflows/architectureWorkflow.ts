import { DBOS } from "@dbos-inc/dbos-sdk";

export class ArchitectureWorkflow {
  @DBOS.step()
  static async stepOne() {
    DBOS.logger.info("Step one completed!");
  }

  @DBOS.step()
  static async stepTwo() {
    DBOS.logger.info("Step two completed!");
  }

  // Call steps from workflows
  @DBOS.workflow()
  static async exampleWorkflow() {
    await ArchitectureWorkflow.stepOne();
    await ArchitectureWorkflow.stepTwo();
  }
}
