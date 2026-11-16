import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import { ScoError } from "../src/cli/errors.js";
import { CliRunner, shellSafeDisplay } from "../src/cli/runner.js";

const fakeBin = new URL("./helpers/fake-sco.mjs", import.meta.url).pathname;

function runner(overrides: Partial<ConstructorParameters<typeof CliRunner>[0]> = {}) {
  return new CliRunner({
    bin: fakeBin,
    defaultTimeoutMs: 5_000,
    maxOutputBytes: 1_024,
    env: process.env,
    ...overrides,
  });
}

describe("shellSafeDisplay", () => {
  it("quotes parts containing spaces or shell metacharacters", () => {
    assert.equal(
      shellSafeDisplay(["sco", "acp", "jobs", "create", "--command=bash run.sh"]),
      'sco acp jobs create "--command=bash run.sh"',
    );
  });
  it("keeps ordinary tokens bare", () => {
    assert.equal(shellSafeDisplay(["sco", "config", "list"]), "sco config list");
  });
});

describe("CliRunner", () => {
  it("returns stdout and exit code", async () => {
    const result = await runner().run({ argv: ["echo", "a", "b"] });
    assert.equal(result.exitCode, 0);
    assert.deepEqual(JSON.parse(result.stdout).argv, ["echo", "a", "b"]);
    assert.equal(result.truncated, false);
    assert.equal(result.timedOut, false);
  });

  it("does not throw on non-zero exit and captures stderr", async () => {
    const result = await runner().run({ argv: ["fail", "7", "reason"] });
    assert.equal(result.exitCode, 7);
    assert.match(result.stderr, /boom: 7 reason/);
  });

  it("propagates the working directory and environment", async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "sco-mcp-env-")));
    const logFile = join(dir, "calls.jsonl");
    const result = await runner({
      env: { ...process.env, SCO_FAKE_LOG: logFile },
    }).run({ argv: ["echo"], cwd: dir });
    assert.equal(result.exitCode, 0);
    const line = readFileSync(logFile, "utf8").trim();
    assert.equal(JSON.parse(line).cwd, dir);
  });

  it("caps stdout and reports truncation", async () => {
    const result = await runner({ maxOutputBytes: 100 }).run({
      argv: ["flood", "5000"],
    });
    assert.equal(result.stdout.length, 100);
    assert.equal(result.truncated, true);
  });

  it("times out long-running commands", async () => {
    await assert.rejects(
      () => runner({ defaultTimeoutMs: 150 }).run({ argv: ["sleep", "5000"] }),
      (error: unknown) =>
        error instanceof ScoError && error.code === "SCO_TIMEOUT",
    );
  });

  it("escalates to SIGKILL when the command ignores SIGTERM", async () => {
    const startedAt = Date.now();
    await assert.rejects(
      () =>
        runner({ defaultTimeoutMs: 200, killGraceMs: 100 }).run({
          argv: ["stubborn"],
        }),
      (error: unknown) =>
        error instanceof ScoError && error.code === "SCO_TIMEOUT",
    );
    assert.ok(Date.now() - startedAt < 3_000, "timeout must not hang");
  });

  it("settles even when a descendant keeps the pipes open", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sco-mcp-orphan-"));
    const pidFile = join(dir, "grandchild.pid");
    const startedAt = Date.now();
    await assert.rejects(
      () =>
        runner({
          defaultTimeoutMs: 200,
          killGraceMs: 100,
          env: { ...process.env, SCO_FAKE_PIDFILE: pidFile },
        }).run({ argv: ["orphan"] }),
      (error: unknown) =>
        error instanceof ScoError && error.code === "SCO_TIMEOUT",
    );
    assert.ok(Date.now() - startedAt < 3_000, "timeout must not wait for EOF");
    const pid = Number(readFileSync(pidFile, "utf8"));
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Already gone.
    }
  });

  it("reports a missing binary with an actionable code", async () => {
    await assert.rejects(
      () => runner({ bin: "/nonexistent/sco-binary" }).run({ argv: ["echo"] }),
      (error: unknown) =>
        error instanceof ScoError &&
        error.code === "SCO_NOT_FOUND" &&
        /SCO_BIN/.test(error.message),
    );
  });

  it("returns argv unchanged in dry-run mode without spawning", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sco-mcp-dry-"));
    const logFile = join(dir, "calls.jsonl");
    const result = await runner({
      bin: "/definitely-not-a-real-binary",
      env: { ...process.env, SCO_FAKE_LOG: logFile },
    }).run({ argv: ["acp", "jobs", "stop"], dryRun: true });
    assert.deepEqual(result.argv, ["acp", "jobs", "stop"]);
    assert.equal(result.dryRun, true);
    assert.equal(result.exitCode, 0);
  });
});
