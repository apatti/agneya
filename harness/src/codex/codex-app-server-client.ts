import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";

export type RpcNotification = { method: string; params: unknown };
export const CODEX_GATEWAY_PROVIDER_ID = "agneya_gateway";

const gatewayProviderConfig = `model_providers.${CODEX_GATEWAY_PROVIDER_ID}={ name = "Nexus Gateway", base_url = "http://127.0.0.1:4000/v1", env_key = "LITELLM_MASTER_KEY", wire_api = "responses", requires_openai_auth = false }`;

export function asObject(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

export class CodexAppServerClient {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly closed: Promise<void>;
  private readonly pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  private nextId = 0;
  private failure?: Error;
  private closing = false;

  constructor(
    env: NodeJS.ProcessEnv,
    onNotification: (notification: RpcNotification) => void,
    onDisconnect: (error: Error) => void,
    toolArgs: readonly string[],
    command = "codex",
    args = ["app-server", "--stdio", ...toolArgs, "-c", gatewayProviderConfig,
      "-c", `model_provider="${CODEX_GATEWAY_PROVIDER_ID}"`],
  ) {
    this.child = spawn(command, args, { env, stdio: "pipe" });
    this.closed = new Promise((resolve) => this.child.once("close", () => resolve()));
    this.child.stderr.on("data", (data: Buffer) => {
      console.error("[codex-app-server]", data.toString());
    });
    const fail = (error: Error) => {
      if (this.failure) return;
      this.failure = error;
      for (const request of this.pending.values()) request.reject(error);
      this.pending.clear();
      onDisconnect(error);
    };
    this.child.on("error", fail);
    this.child.stdin.on("error", fail);
    this.child.on("close", (code, signal) => {
      if (this.closing && this.pending.size === 0) {
        return;
      }
      fail(
        new Error(
          `Codex app-server disconnected (${signal ?? code}).`)
      )
    });
    createInterface({ input: this.child.stdout }).on("line", (line) => {
      try {
        const message = asObject(JSON.parse(line));
        if (!message) throw new Error("Expected a JSON object from Codex app-server.");
        if (typeof message.method === "string") {
          if (typeof message.id === "number" || typeof message.id === "string") {
            // Do not approve server-initiated tools or interactive requests.
            this.send({ id: message.id, error: { code: -32601, message: "Agneya does not grant this request" } });
          } else {
            onNotification({ method: message.method, params: message.params });
          }
        } else if (typeof message.id === "number") {
          const pending = this.pending.get(message.id);
          if (!pending) return;
          const error = asObject(message.error);
          if (error) pending.reject(new Error(String(error.message ?? "Codex request failed")));
          else pending.resolve(message.result);
        }
      } catch (error) {
        fail(error instanceof Error ? error : new Error(String(error)));
        this.child.kill();
      }
    });
  }

  async initialize(): Promise<void> {
    await this.request("initialize", { clientInfo: { name: "agneya", version: "0.1.0" } });
    this.send({ method: "initialized" });
  }

  async request(method: string, params: object): Promise<unknown> {
    if (this.failure) throw this.failure;
    const id = ++this.nextId;
    const result = Promise.withResolvers<unknown>();
    this.pending.set(id, result);
    const timer = setTimeout(() => result.reject(new Error(`Codex app-server request timed out: ${method}`)), 30_000);
    try {
      this.send({ id, method, params });
      return await result.promise;
    } finally {
      clearTimeout(timer);
      this.pending.delete(id);
    }
  }

  async close(): Promise<void> {
    this.closing = true;
    const timer = setTimeout(() => this.child.kill("SIGKILL"), 2_000);
    try {
      this.child.stdin.end();
      await this.closed;
    } finally {
      clearTimeout(timer);
    }
  }

  private send(message: object): void {
    if (this.failure) throw this.failure;
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }
}
