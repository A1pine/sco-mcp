import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseSubcommands } from "../src/tools/capabilities.js";
import { createHarness } from "./helpers/harness.js";
import { payloadOf, textOf } from "./helpers/harness.js";

const HELP: Record<string, string> = {
  acp: "## Available Commands\n\n  • jobs        Manage jobs\n\n## Flags\n",
  ccr: [
    "Available Commands:",
    "  help        Help about any command",
    "  images      List and get images for ccr.",
    "  labels      Create and manage labels for ccr repository.",
    "  namespaces  List and get namespaces for ccr.",
    "  version     Print ccr version",
    "Flags:",
  ].join("\n"),
};

const helpRunner = (request: { argv: string[] }) => ({
  stdout: HELP[request.argv[0] ?? ""] ?? "",
});

describe("parseSubcommands", () => {
  it("reads the rendered markdown layout", () => {
    const help = [
      "  ## Available Commands",
      "",
      "  • jobs        Manage jobs",
      "",
      "  ## Flags",
      "",
      "  • -h, --help  Help for acp",
    ].join("\n");
    assert.deepEqual(parseSubcommands(help), ["jobs"]);
  });

  it("reads the plain table layout and skips plumbing", () => {
    const help = [
      "Available Commands:",
      "  help        Help about any command",
      "  dir-quota   Manage quota rules of directory in volume",
      "  volume      Manage volume",
      "",
      "Flags:",
      "  -h, --help  help for afs",
    ].join("\n");
    assert.deepEqual(parseSubcommands(help), ["dir-quota", "volume"]);
  });

  it("returns nothing when the section is missing", () => {
    assert.deepEqual(parseSubcommands("Error: something failed\n"), []);
  });
});

describe("sco_capabilities", () => {
  it("reports each probed group and what it exposes", async () => {
    const h = await createHarness({ handler: helpRunner });
    try {
      const result = await h.call("sco_capabilities", { groups: ["acp", "ccr"] });
      assert.ok(!result.isError);
      const groups = payloadOf(result).groups as Array<{
        group: string;
        ok: boolean;
        commands: string[];
      }>;
      assert.deepEqual(groups[0]?.commands, ["jobs"]);
      assert.deepEqual(groups[1]?.commands, ["images", "labels", "namespaces"]);
      assert.deepEqual(
        h.runner.requests.map((request) => request.argv),
        [
          ["acp", "--help"],
          ["ccr", "--help"],
        ],
      );
    } finally {
      await h.close();
    }
  });

  it("marks a group whose help produced no commands as unavailable", async () => {
    const h = await createHarness({ handler: () => ({ stdout: "boom\n" }) });
    try {
      const result = await h.call("sco_capabilities", { groups: ["aec2"] });
      const groups = payloadOf(result).groups as Array<{
        ok: boolean;
        commands: string[];
      }>;
      assert.equal(groups[0]?.ok, false);
      assert.deepEqual(groups[0]?.commands, []);
      assert.match(textOf(result), /unavailable/);
    } finally {
      await h.close();
    }
  });

  it("probes every area by default", async () => {
    const h = await createHarness();
    try {
      const result = await h.call("sco_capabilities", {});
      assert.equal(h.runner.requests.length, 5);
      assert.equal(result.isError, true);
    } finally {
      await h.close();
    }
  });
});
