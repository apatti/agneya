import { defineExtension, hook, ToolTask } from "@earendil-works/pi-durable";
import type { ToolPolicy } from "../../contracts/tool-policy.ts";
import { getPiToolCapability } from "../pi-durable-tool-policy.ts";

export function createAgneyaToolGuard(policy: ToolPolicy) {
  const allowed = new Set(policy.capabilities);
  const approvals = new Set(policy.approvalRequired ?? []);

  return defineExtension({
    name: "agneya-tool-guard",
    hooks: [
      hook(ToolTask, {
        beforeTool: (call) => {
          const capability = getPiToolCapability(call.name);

          if (!capability) {
            return {
              block: `Unknown tool: ${call.name}`,
            };
          }

          if (!allowed.has(capability)) {
            return {
              block: `Unauthorized tool: ${capability}`,
            };
          }

          if (approvals.has(capability)) {
            return {
              block: `Approval required for tool: ${capability}`
            }
          }

          return undefined;
        }
      })
    ]
  });
}
