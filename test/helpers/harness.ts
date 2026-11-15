import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

import { loadConfig, type ScoMcpConfig } from "../../src/config.js";
import { createServer } from "../../src/server.js";
import { FakeRunner, type FakeHandler } from "./fake-runner.js";

export interface HarnessOptions {
  env?: NodeJS.ProcessEnv;
  config?: ScoMcpConfig;
  handler?: FakeHandler;
}

export interface Harness {
  client: Client;
  runner: FakeRunner;
  config: ScoMcpConfig;
  call(name: string, args?: Record<string, unknown>): Promise<CallToolResult>;
  toolNames(): Promise<string[]>;
  close(): Promise<void>;
}

/** Boot the real MCP server over an in-memory transport with a fake CLI. */
export async function createHarness(options: HarnessOptions = {}): Promise<Harness> {
  const config = options.config ?? loadConfig(options.env ?? {});
  const runner = new FakeRunner(options.handler);
  const server = createServer({ config, runner });

  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);

  const client = new Client({ name: "sco-mcp-test", version: "0.0.0" });
  await client.connect(clientTransport);

  return {
    client,
    runner,
    config,
    async call(name, args = {}) {
      return (await client.callTool({ name, arguments: args })) as CallToolResult;
    },
    async toolNames() {
      const { tools } = await client.listTools();
      return tools.map((tool) => tool.name).sort();
    },
    async close() {
      await client.close();
      await server.close();
    },
  };
}

/** Narrow a CallToolResult's payload for assertions. */
export function payloadOf(result: CallToolResult): Record<string, unknown> {
  if (!result.structuredContent) {
    throw new Error(`tool returned no structuredContent: ${JSON.stringify(result)}`);
  }
  return result.structuredContent as Record<string, unknown>;
}

export function textOf(result: CallToolResult): string {
  const first = result.content?.[0];
  if (!first || first.type !== "text") {
    throw new Error(`tool returned no text content: ${JSON.stringify(result)}`);
  }
  return first.text;
}
