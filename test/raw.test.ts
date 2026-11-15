import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { classifyRawArgv } from "../src/tools/raw.js";
import { createHarness, payloadOf, textOf } from "./helpers/harness.js";

const ALLOW = { SCO_ALLOW_RAW: "1" };

describe("classifyRawArgv", () => {
  it("treats query verbs as read-only", () => {
    for (const argv of [
      ["version"],
      ["acp", "jobs", "list"],
      ["acp", "jobs", "describe", "job-1"],
      ["ccr", "builds", "log", "-n=ns", "b-1"],
      ["config", "profiles", "list"],
    ]) {
      assert.equal(classifyRawArgv(argv), "read-only", argv.join(" "));
    }
  });

  it("treats any mutating verb as mutating", () => {
    for (const argv of [
      ["acp", "jobs", "delete", "job-1"],
      ["cci", "apps", "update", "app-1", "--replicas=2"],
      ["afs", "dir-acl", "create", "-i=vol"],
      ["aec2", "clusters", "add-node", "--aec2-name=c"],
    ]) {
      assert.equal(classifyRawArgv(argv), "mutating", argv.join(" "));
    }
  });

  it("ignores flags so a flag value cannot smuggle a verb", () => {
    assert.equal(
      classifyRawArgv(["acp", "jobs", "list", "--user-name=create"]),
      "read-only",
    );
  });
});

describe("sco_raw", () => {
  it("is not registered by default", async () => {
    const h = await createHarness({ env: {} });
    try {
      assert.ok(!(await h.toolNames()).includes("sco_raw"));
    } finally {
      await h.close();
    }
  });

  it("is registered when SCO_ALLOW_RAW is enabled", async () => {
    const h = await createHarness({ env: ALLOW });
    try {
      assert.ok((await h.toolNames()).includes("sco_raw"));
    } finally {
      await h.close();
    }
  });

  it("runs read-only commands without confirmation", async () => {
    const h = await createHarness({
      env: ALLOW,
      handler: () => ({ stdout: '{"items":[]}' }),
    });
    try {
      const result = await h.call("sco_raw", {
        argv: ["acp", "jobs", "list", "--workspace-name=ws-1"],
      });
      assert.notEqual(result.isError, true);
      assert.deepEqual(h.runner.lastRequest().argv, [
        "acp",
        "jobs",
        "list",
        "--workspace-name=ws-1",
      ]);
      assert.deepEqual(payloadOf(result).json, { items: [] });
    } finally {
      await h.close();
    }
  });

  it("requires confirmation for mutating verbs", async () => {
    const h = await createHarness({ env: ALLOW });
    try {
      const blocked = await h.call("sco_raw", {
        argv: ["acp", "jobs", "stop", "job-1"],
      });
      assert.equal(blocked.isError, true);
      assert.match(textOf(blocked), /SCO_CONFIRM_REQUIRED/);
      assert.equal(h.runner.requests.length, 0);

      await h.call("sco_raw", {
        argv: ["acp", "jobs", "stop", "job-1"],
        confirm: true,
      });
      assert.deepEqual(h.runner.lastRequest().argv, [
        "acp",
        "jobs",
        "stop",
        "job-1",
      ]);
    } finally {
      await h.close();
    }
  });

  it("stays blocked in read-only mode", async () => {
    const h = await createHarness({ env: { ...ALLOW, SCO_READ_ONLY: "1" } });
    try {
      const result = await h.call("sco_raw", {
        argv: ["cci", "apps", "delete", "app-1"],
        confirm: true,
      });
      assert.equal(result.isError, true);
      assert.match(textOf(result), /SCO_READ_ONLY/);
    } finally {
      await h.close();
    }
  });

  it("rejects argv that does not start with a subcommand", async () => {
    const h = await createHarness({ env: ALLOW });
    try {
      const result = await h.call("sco_raw", { argv: ["--version"] });
      assert.equal(result.isError, true);
      assert.match(textOf(result), /must start with an sco subcommand/);
      assert.equal(h.runner.requests.length, 0);
    } finally {
      await h.close();
    }
  });

  it("refuses blocking follow mode", async () => {
    const h = await createHarness({ env: ALLOW });
    try {
      const result = await h.call("sco_raw", {
        argv: ["acp", "jobs", "stream-logs", "job-1", "--follow"],
      });
      assert.equal(result.isError, true);
      assert.match(textOf(result), /would block until interrupted/);
      assert.equal(h.runner.requests.length, 0);
    } finally {
      await h.close();
    }
  });

  it("honours a caller timeout and JSON opt-out", async () => {
    const h = await createHarness({
      env: ALLOW,
      handler: (request) => ({ stdout: "plain text" }),
    });
    try {
      const result = await h.call("sco_raw", {
        argv: ["version"],
        timeoutMs: 5000,
        parseJson: false,
      });
      assert.equal(h.runner.lastRequest().timeoutMs, 5000);
      assert.equal(payloadOf(result).json, undefined);
      assert.match(textOf(result), /plain text/);
    } finally {
      await h.close();
    }
  });
});
