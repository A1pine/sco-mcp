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
      instructions:
        "Tools for the SenseCore SCO CLI. Query tools are read-only; mutating tools require confirm: true and are " +
        "blocked entirely when SCO_READ_ONLY=1. Workspace and AEC2 default to SCO_WORKSPACE / SCO_AEC2.",
    },
  );

  registerDiagnosticsTools(server, context);
  registerAcpTools(server, context);
  registerCciTools(server, context);
  registerAec2Tools(server, context);
  registerAfsTools(server, context);
  registerCcrTools(server, context);
  registerRawTool(server, context);

  return server;
}
