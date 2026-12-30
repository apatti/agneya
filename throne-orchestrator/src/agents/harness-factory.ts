import {
  PiDurable,
  CodexHarness,
  type AgentHarness,
} from '@sutra/harness';

import type { HarnessType } from './types.js';

export function createHarness(
  type: HarnessType
): AgentHarness {
  switch (type) {
    case "pi-durable":
      return new PiDurable();
    case "codex":
      return new CodexHarness();
    default:
      throw new Error(`Unknown harness type: ${type}`);
  }
}
