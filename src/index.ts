#!/usr/bin/env node
/**
 * Stdio entry point. Logs only to stderr so stdout stays a clean JSON-RPC
 * channel.
 */

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { createServer, SERVER_NAME, SERVER_VERSION } from "./server.js";

const HELP = `${SERVER_NAME} ${SERVER_VERSION}

Usage: sco-mcp [--help] [--version]

Runs an MCP server over stdio that wraps the SenseCore \`sco\` CLI.
Configuration is read from the environment:

  SCO_BIN                 sco executable (default: sco)
  SCO_WORKSPACE           default workspace name
  SCO_AEC2                default AEC2 cluster name
  SCO_PROFILE             CLI profile
  SCO_SUBSCRIPTION        subscription override
  SCO_RESOURCE_GROUP      resource group override
  SCO_TIMEOUT_MS          per-call timeout (default: 120000)
  SCO_MAX_OUTPUT_BYTES    per-stream output cap (default: 1048576)
  SCO_READ_ONLY           set to 1 to block mutating tools
  SCO_ALLOW_RAW           set to 0 to disable the sco_raw escape hatch
`;

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    process.stdout.write(HELP);
    return;
  }
  if (args.includes("--version") || args.includes("-v")) {
    process.stdout.write(`${SERVER_VERSION}\n`);
    return;
  }

  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);

  const shutdown = async (signal: string): Promise<void> => {
    process.stderr.write(`${SERVER_NAME}: received ${signal}, shutting down\n`);
    await server.close();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((error: unknown) => {
  process.stderr.write(
    `${SERVER_NAME} failed to start: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`,
  );
  process.exit(1);
});
