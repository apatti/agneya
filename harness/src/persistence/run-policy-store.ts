import { open, readFile, stat } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { validateToolPolicy, type ToolCapability, type ToolPolicy } from "../contracts/tool-policy.ts";

type SupportsCapability = (value: unknown) => value is ToolCapability;

export async function readRunPolicy(path: string, supportsCapability: SupportsCapability): Promise<ToolPolicy> {
  const filename = `${path}.policy.json`;
  try {
    return validateToolPolicy(JSON.parse(await readFile(filename, "utf8")), supportsCapability);
  } catch (cause) {
    throw new Error(`Cannot reopen session without a valid tool policy: ${filename}`, { cause });
  }
}

export async function saveRunPolicy(
  path: string,
  policy: ToolPolicy,
  supportsCapability: SupportsCapability,
): Promise<ToolPolicy> {
  const serialized = JSON.stringify(validateToolPolicy(policy, supportsCapability));
  const filename = `${path}.policy.json`;
  const dbExists = await stat(path, { throwIfNoEntry: false });
  if (!dbExists) {
    const file = await open(filename, "wx", 0o600).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
      return undefined;
    });
    if (file) {
      try {
        await file.writeFile(serialized, "utf8");
        await file.sync();
      } finally {
        await file.close();
      }
    }
  }

  const saved = await readRunPolicy(path, supportsCapability);
  if (!isDeepStrictEqual(saved, JSON.parse(serialized))) {
    throw new Error(`The tool policy does not match the saved run: ${filename}`);
  }
  return saved;
}
