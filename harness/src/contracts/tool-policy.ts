export type ToolCapability =
  | "filesystem.read"
  | "filesystem.write"
  | "filesystem.search"
  | "shell.execute"
  | "git.read"
  | "git.write"
  | "browser.read"
  | "browser.interact";

export interface ToolPolicy {
  capabilities: readonly ToolCapability[];
  networkAccess: boolean;
  allowedPaths?: readonly string[];
  approvalRequired?: readonly ToolCapability[];
}
