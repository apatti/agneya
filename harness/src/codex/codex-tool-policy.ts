import { resolve } from "node:path";
import { TOOL_CAPABILITIES, validateToolPolicy, type ToolPolicy } from "../contracts/tool-policy.ts";

type SandboxPolicy =
  | { type: "readOnly"; networkAccess: boolean }
  | {
    type: "workspaceWrite";
    writableRoots: string[];
    networkAccess: boolean;
    excludeTmpdirEnvVar: true;
    excludeSlashTmp: true;
  };

type CodexToolConfig = {
  appServerArgs: string[];
  thread: { approvalPolicy: "never"; sandbox: "read-only" | "workspace-write" };
  turn: { sandboxPolicy: SandboxPolicy };
};

const capabilities = new Set<unknown>(TOOL_CAPABILITIES);

export function resolveCodexToolPolicy(policy: ToolPolicy, workingDirectory: string): CodexToolConfig {
  const validated = validateToolPolicy(policy, (value) => capabilities.has(value));
  if (validated.allowedPaths !== undefined || validated.approvalRequired?.length) {
    throw new Error("Codex cannot enforce ToolPolicy path allowlists or interactive approvals in this adapter.");
  }

  const allowed = new Set(validated.capabilities);
  const shell = allowed.has("shell.execute");
  const write = allowed.has("filesystem.write");
  if (!shell && (allowed.size > 0 || validated.networkAccess)) {
    throw new Error("Codex requires shell.execute for filesystem capabilities or tool network access.");
  }
  if (shell && !allowed.has("filesystem.read")) {
    throw new Error("Codex shell.execute requires filesystem.read because shell commands can read files.");
  }

  return {
    appServerArgs: [
      shell ? "--enable" : "--disable", "shell_tool",
      shell ? "--enable" : "--disable", "unified_exec",
      "--disable", "apps", "--disable", "hooks", "--disable", "multi_agent", "--disable", "multi_agent_v2",
      "-c", 'web_search="disabled"',
      // Keep proxy credentials out of the environment supplied to shell tools.
      "-c", 'shell_environment_policy.inherit="none"',
      "-c", 'shell_environment_policy.exclude=["LITELLM_MASTER_KEY"]',
    ],
    thread: { approvalPolicy: "never", sandbox: write ? "workspace-write" : "read-only" },
    turn: {
      sandboxPolicy: write
        ? {
          type: "workspaceWrite", writableRoots: [resolve(workingDirectory)],
          networkAccess: validated.networkAccess, excludeTmpdirEnvVar: true, excludeSlashTmp: true,
        }
        : { type: "readOnly", networkAccess: validated.networkAccess },
    },
  };
}
