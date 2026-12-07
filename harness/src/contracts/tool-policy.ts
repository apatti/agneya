export const TOOL_CAPABILITIES = [
  "filesystem.read",
  "filesystem.write",
  "shell.execute",
] as const;

export type ToolCapability = (typeof TOOL_CAPABILITIES)[number];

export interface ToolPolicy {
  capabilities: readonly ToolCapability[];
  networkAccess: boolean;
  allowedPaths?: readonly string[];
  approvalRequired?: readonly ToolCapability[];
}

function isCapabilityList(
  list: unknown,
  supportsCapability: (value: unknown) => boolean,
): boolean {
  return Array.isArray(list) && list.every(supportsCapability);
}

export function validateToolPolicy(
  value: unknown,
  supportsCapability: (value: unknown) => boolean,
): ToolPolicy {
  if (typeof value !== "object" || value === null ||
      !("capabilities" in value) || !isCapabilityList(value.capabilities, supportsCapability) ||
      !("networkAccess" in value) || typeof value.networkAccess !== "boolean" ||
      ("allowedPaths" in value && value.allowedPaths !== undefined &&
        (!Array.isArray(value.allowedPaths) || !value.allowedPaths.every((path) => typeof path === "string"))) ||
      ("approvalRequired" in value && value.approvalRequired !== undefined && !isCapabilityList(value.approvalRequired, supportsCapability))) {
    throw new Error("Invalid run tool policy.");
  }
  return value as ToolPolicy;
}
