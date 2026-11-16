import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { diagnoseFailure } from "../src/tools/result.js";
import type { ScoRunResult } from "../src/cli/runner.js";
import { createHarness } from "./helpers/harness.js";
import { payloadOf, textOf } from "./helpers/harness.js";

function failure(overrides: Partial<ScoRunResult> = {}): ScoRunResult {
  return {
    argv: ["ccr", "builds", "create"],
    command: "sco ccr builds create",
    exitCode: 1,
    stdout: "",
    stderr: "",
    durationMs: 5,
    truncated: false,
    timedOut: false,
    dryRun: false,
    ...overrides,
  };
}

describe("diagnoseFailure", () => {
  it("points at sco_capabilities when the subcommand is missing", () => {
    const hint = diagnoseFailure(
      failure({ stderr: 'Error: unknown command "builds" for "ccr"' }),
    );
    assert.match(String(hint), /sco_capabilities/);
  });

  it("explains a missing subscription", () => {
    const hint = diagnoseFailure(
      failure({ stderr: '{"level":"fatal","message":"SubscriptionName is required"}' }),
    );
    assert.match(String(hint), /SCO_SUBSCRIPTION/);
  });

  it("distinguishes expired credentials from missing permission", () => {
    assert.match(String(diagnoseFailure(failure({ stderr: "401 Unauthorized" }))), /refresh/);
    assert.match(String(diagnoseFailure(failure({ stderr: "403 Forbidden" }))), /not permitted/);
  });

  it("stays silent for ordinary business failures", () => {
    assert.equal(diagnoseFailure(failure({ stderr: "job not found" })), undefined);
  });
});

describe("failure hints in tool results", () => {
  it("attaches the hint to a failed call", async () => {
    const h = await createHarness({
      handler: () => ({ exitCode: 70, stderr: 'Error: unknown command "builds" for "ccr"\n' }),
    });
    try {
      const result = await h.call("sco_ccr_build_list", { namespace: "ns" });
      assert.equal(result.isError, true);
      assert.match(String(payloadOf(result).hint), /sco_capabilities/);
      assert.match(textOf(result), /hint: /);
    } finally {
      await h.close();
    }
  });

  it("omits the hint key when nothing applies", async () => {
    const h = await createHarness({
      handler: () => ({ exitCode: 1, stderr: "job not found\n" }),
    });
    try {
      const result = await h.call("sco_ccr_build_list", { namespace: "ns" });
      assert.equal(payloadOf(result).hint, undefined);
      assert.doesNotMatch(textOf(result), /hint:/);
    } finally {
      await h.close();
    }
  });
});
