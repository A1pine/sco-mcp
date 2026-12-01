#!/usr/bin/env node
/**
 * Call one tool on the locally built sco-mcp server over stdio.
 *
 * Usage: node scripts/mcp-call.mjs <tool-name> '<json-args>'
 *
 * Spawns dist/src/index.js fresh each time, so a rebuild is picked up without
 * restarting the MCP host. Workspace/cluster defaults are taken from the
 * environment (SCO_WORKSPACE / SCO_AEC2); nothing site-specific is baked in.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const [, , toolName, argsJson = "{}"] = process.argv;
if (!toolName) {
  console.error("usage: mcp-call.mjs <tool> '<json>'");
  process.exit(2);
}

const env = { ...process.env, SCO_BIN: process.env.SCO_BIN ?? `${process.env.HOME}/.sco/bin/sco` };
// Only forward the defaults when the caller set them; the server reads these.
if (!process.env.SCO_TIMEOUT_MS) env.SCO_TIMEOUT_MS = "60000";

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [new URL("../dist/src/index.js", import.meta.url).pathname],
  env,
  stderr: "inherit",
});

const client = new Client({ name: "sco-mcp-cli", version: "0.0.1" });
await client.connect(transport);

const args = JSON.parse(argsJson);
try {
  const res = await client.callTool({ name: toolName, arguments: args });
  for (const item of res.content ?? []) {
    if (item.type === "text") process.stdout.write(item.text + "\n");
    else process.stdout.write(JSON.stringify(item) + "\n");
  }
  if (res.isError) process.exitCode = 1;
} finally {
  await client.close();
}
