import { CodingTools } from "@earendil-works/pi-durable/tools";
import type { ToolCapability, ToolPolicy } from "../contracts/tool-policy.ts";

export const PI_TOOL_CAPABILITIES = {
  read: "filesystem.read",
  write: "filesystem.write",
  edit: "filesystem.write",
  bash: "shell.execute",
} as const satisfies Record<string, ToolCapability>;

const supportedPiCapabilities = new Set<string>(Object.values(PI_TOOL_CAPABILITIES));

export function isSupportedPiCapability(value: unknown): value is ToolCapability {
  return typeof value === "string" && supportedPiCapabilities.has(value);
}

export function getPiToolCapability(name: string): ToolCapability | undefined {
  return Object.hasOwn(PI_TOOL_CAPABILITIES, name)
    ? PI_TOOL_CAPABILITIES[name as keyof typeof PI_TOOL_CAPABILITIES]
    : undefined;
}

export function resolvePiTools(policy: ToolPolicy) {
  const allowed = new Set(policy.capabilities);
  return (CodingTools.tools ?? []).filter((tool) => {
    const capability = getPiToolCapability(tool.name);
    return capability !== undefined && allowed.has(capability);
  });
}
