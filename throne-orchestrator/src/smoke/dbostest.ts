import { DBOS } from "@dbos-inc/dbos-sdk";
import { TestWorkflow } from "./testworkflow.js";

const systemDatabaseUrl = process.env.DBOS_SYSTEM_DATABASE_URL;
if (!systemDatabaseUrl) {
  throw new Error("Set DBOS_SYSTEM_DATABASE_URL in throne-orchestrator/.env or in your environment.");
}

DBOS.setConfig({ name: "agneya-throne", systemDatabaseUrl, runAdminServer: false });

await DBOS.launch();
try {
  const workflowID = "testest";
  const handle = await DBOS.getWorkflowStatus(workflowID)
    ? DBOS.retrieveWorkflow(workflowID)
    : await DBOS.startWorkflow(TestWorkflow,
    { workflowID}).exampleWorkflow(5);
  const result = await handle.getResult();
  console.log(result);
} finally {
  await DBOS.shutdown();
}
