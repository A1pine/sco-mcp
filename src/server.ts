/**
 * MCP server assembly.
 *
 * `createServer` is dependency-injectable: tests pass an in-memory runner and a
 * fixed config, production passes nothing and reads the environment.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { CliRunner, type ScoRunner } from "./cli/runner.js";
import { loadConfig, type ScoMcpConfig } from "./config.js";
import type { ToolContext } from "./tools/context.js";
import { registerAcpTools } from "./tools/acp.js";
import { registerAec2Tools } from "./tools/aec2.js";
import { registerAfsTools } from "./tools/afs.js";
import { registerCapabilityTools } from "./tools/capabilities.js";
import { registerCciTools } from "./tools/cci.js";
import { registerCcrTools } from "./tools/ccr.js";
import { registerRawTool } from "./tools/raw.js";
import { registerDiagnosticsTools } from "./tools/diagnostics.js";

export const SERVER_NAME = "sco-mcp";
export const SERVER_VERSION = "0.1.0";

export interface CreateServerOptions {
  config?: ScoMcpConfig;
  runner?: ScoRunner;
}

export function createServer(options: CreateServerOptions = {}): McpServer {
  const config = options.config ?? loadConfig();
  const runner =
    options.runner ??
    new CliRunner({
      bin: config.bin,
      defaultTimeoutMs: config.timeoutMs,
      maxOutputBytes: config.maxOutputBytes,
    });

  const context: ToolContext = { config, runner };

  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions: [
        "Typed tools for the SenseCore SCO CLI (ACP jobs, CCI apps, AEC2 clusters, AFS storage, CCR images).",
        "Read tools run immediately. Mutating tools need confirm: true; without it they return the exact argv that",
        "would have run. Pass dryRun: true to preview a mutation. Every mutation is refused when SCO_READ_ONLY=1.",
        "Workspace-scoped tools default to SCO_WORKSPACE and cluster-scoped tools to SCO_AEC2.",
        "Start with sco_doctor when a call fails unexpectedly, and prefer the typed tools over sco_raw.",
      ].join(" "),
    },
  );

  registerDiagnosticsTools(server, context);
  registerCapabilityTools(server, context);
  registerAcpTools(server, context);
  registerCciTools(server, context);
  registerAec2Tools(server, context);
  registerAfsTools(server, context);
  registerCcrTools(server, context);
  registerRawTool(server, context);

  return server;
}
