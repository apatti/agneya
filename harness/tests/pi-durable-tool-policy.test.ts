import assert from "node:assert/strict";
import { test } from "node:test";
import { getPiToolCapability, isSupportedPiCapability, resolvePiTools } from "../src/pi-durable/pi-durable-tool-policy.ts";

test("filesystem.write selects write and edit without granting read or shell", () => {
  const tools = resolvePiTools({ capabilities: ["filesystem.write"], networkAccess: false });
  assert.deepEqual(tools.map((tool) => tool.name), ["write", "edit"]);
});

test("an empty tool policy selects no tools", () => {
  assert.deepEqual(resolvePiTools({ capabilities: [], networkAccess: false }), []);
});

test("the Pi mapping rejects unknown tools and capabilities", () => {
  assert.equal(getPiToolCapability("bash"), "shell.execute");
  assert.equal(getPiToolCapability("toString"), undefined);
  assert.equal(isSupportedPiCapability("filesystem.read"), true);
  assert.equal(isSupportedPiCapability("filesystem.search"), false);
});
