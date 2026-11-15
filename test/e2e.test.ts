/**
 * End-to-end: real stdio transport, real child process, fake `sco` binary.
 *
 * The in-memory tests prove the tools build the right argv; this test proves
 * the argv actually reaches a process and that output flows back to a client
 * over the wire protocol.
 */

import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { after, describe, it } from "node:test";
import { promisify } from "node:util";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

import { payloadOf, textOf } from "./helpers/harness.js";

const ENTRY = fileURLToPath(new URL("../src/index.js", import.meta.url));
const FAKE_SCO = fileURLToPath(new URL("./helpers/fake-sco.mjs", import.meta.url));

const tempDirs: string[] = [];

after(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function startServer(env: Record<string, string>): Promise<Client> {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [ENTRY],
    env,
  });
  const client = new Client({ name: "e2e", version: "0.0.0" });
  await client.connect(transport);
  return client;
}

/**
 * The SDK types callTool results against the tool's own schema generic, which
 * makes them structurally incompatible with CallToolResult. One cast here
 * keeps the assertions readable.
 */
async function callTool(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<CallToolResult> {
  return (await client.callTool({ name, arguments: args })) as unknown as CallToolResult;
}

const run = promisify(execFile);

async function tempLog(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "sco-mcp-e2e-"));
  tempDirs.push(dir);
  return join(dir, "calls.jsonl");
}

describe("stdio end-to-end", () => {
  it("spawns the configured binary and returns its output", async () => {
    const log = await tempLog();
    const client = await startServer({
      SCO_BIN: FAKE_SCO,
      SCO_FAKE_LOG: log,
      SCO_WORKSPACE: "ws-1",
    });

    try {
      const version = await callTool(client, "sco_version");
      assert.match(textOf(version), /v9\.9\.9-fake/);

      const list = await callTool(client, "sco_acp_job_list", { pageSize: 5 });
      const payload = payloadOf(list);
      assert.equal(payload.exitCode, 0);
      assert.deepEqual(payload.json, {
        argv: [
          "acp",
          "jobs",
          "list",
          "--workspace-name=ws-1",
          "--page-size=5",
          "-o=json",
        ],
      });

      const calls = (await readFile(log, "utf8"))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as { argv: string[] });
      assert.deepEqual(
        calls.map((call) => call.argv),
        [
          ["version"],
          ["acp", "jobs", "list", "--workspace-name=ws-1", "--page-size=5", "-o=json"],
        ],
      );
    } finally {
      await client.close();
    }
  });

  it("reports a missing binary as an actionable tool error", async () => {
    const client = await startServer({
      SCO_BIN: "/nonexistent/sco-binary",
      SCO_WORKSPACE: "ws-1",
    });
    try {
      const result = await callTool(client, "sco_version");
      assert.equal(result.isError, true);
      assert.match(textOf(result), /SCO_NOT_FOUND/);
      assert.match(textOf(result), /SCO_BIN/);
    } finally {
      await client.close();
    }
  });
});

describe("cli flags", () => {
  it("prints help that matches the real defaults", async () => {
    const { stdout } = await run(process.execPath, [ENTRY, "--help"]);
    assert.match(stdout, /set to 1 to expose the sco_raw escape hatch/);
    assert.match(stdout, /SCO_ALLOW_RAW/);
  });
});
