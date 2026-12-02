import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import { createHarness, payloadOf, textOf } from "./helpers/harness.js";

describe("diagnostics tools", () => {
  const harness = createHarness();

  after(async () => {
    await (await harness).close();
  });

  it("advertises the diagnostic tool set", async () => {
    const { toolNames } = await harness;
    const names = await toolNames();
    for (const name of [
      "sco_config_get",
      "sco_config_list",
      "sco_config_profiles_describe",
      "sco_config_profiles_list",
      "sco_doctor",
      "sco_version",
    ]) {
      assert.ok(names.includes(name), `missing tool ${name}`);
    }
  });

  it("runs `sco version` without extra flags when the env is empty", async () => {
    const { call, runner } = await harness;
    const result = await call("sco_version");
    assert.equal(payloadOf(result).exitCode, 0);
    assert.deepEqual(runner.lastRequest().argv, ["version"]);
  });

  it("passes global profile flags through", async () => {
    const h = await createHarness({
      env: { SCO_PROFILE: "prod", SCO_SUBSCRIPTION: "sub-1" },
      handler: () => ({ stdout: "ok" }),
    });
    try {
      await h.call("sco_config_list");
      assert.deepEqual(h.runner.lastRequest().argv, [
        "config",
        "list",
        "--profile=prod",
        "--subscription=sub-1",
      ]);
    } finally {
      await h.close();
    }
  });

  it("passes the property as a positional argument", async () => {
    const { call, runner } = await harness;
    await call("sco_config_get", { property: "aec2.subscription" });
    assert.deepEqual(runner.lastRequest().argv, [
      "config",
      "get",
      "aec2.subscription",
    ]);
  });

  it("describes a profile by name", async () => {
    const { call, runner } = await harness;
    await call("sco_config_profiles_describe", { profileName: "staging" });
    assert.deepEqual(runner.lastRequest().argv, [
      "config",
      "profiles",
      "describe",
      "staging",
    ]);
  });

  it("returns parsed JSON in structuredContent and pretty text", async () => {
    const h = await createHarness({
      handler: () => ({ stdout: '{"jobs":[{"id":"j1"}],"total":1}' }),
    });
    try {
      const result = await h.call("sco_config_list");
      assert.deepEqual(payloadOf(result).json, { jobs: [{ id: "j1" }], total: 1 });
      assert.match(textOf(result), /"total": 1/);
    } finally {
      await h.close();
    }
  });

  for (const stream of ["stdout", "stderr"] as const) {
    it(`reports structured ${stream} clipping below the runner limit`, async () => {
      const output = "x".repeat(25_000);
      const h = await createHarness({ handler: () => ({ [stream]: output }) });
      try {
        const result = await h.call("sco_version");
        const payload = payloadOf(result);
        assert.equal(payload.truncated, true);
        assert.match(String(payload[stream]), /5000 characters clipped/);
        assert.ok(textOf(result).includes(output));
      } finally {
        await h.close();
      }
    });
  }

  it("reports a non-zero exit as an MCP error with stderr", async () => {
    const h = await createHarness({
      handler: () => ({ exitCode: 2, stderr: "invalid profile" }),
    });
    try {
      const result = await h.call("sco_version");
      assert.equal(result.isError, true);
      assert.match(textOf(result), /exit 2/);
      assert.match(textOf(result), /invalid profile/);
    } finally {
      await h.close();
    }
  });

  it("marks the doctor report unhealthy when a check fails", async () => {
    const h = await createHarness({
      handler: (request) =>
        request.argv[0] === "config"
          ? { exitCode: 1, stderr: "no config" }
          : { stdout: "sco version v1" },
    });
    try {
      const result = await h.call("sco_doctor");
      assert.equal(result.isError, true);
      const payload = payloadOf(result);
      assert.equal(payload.ok, false);
      assert.deepEqual(
        (payload.config as Record<string, unknown>).exitCode,
        1,
      );
      assert.equal(h.runner.requests.length, 3);
    } finally {
      await h.close();
    }
  });

  it("surfaces a spawn failure through ScoError", async () => {
    const h = await createHarness({
      handler: () => {
        throw new Error("sco executable not found: sco");
      },
    });
    try {
      const result = await h.call("sco_version");
      assert.equal(result.isError, true);
      assert.match(textOf(result), /SCO_EXIT/);
    } finally {
      await h.close();
    }
  });
});

describe("server metadata", () => {
  it("advertises the safety contract in its instructions", async () => {
    const h = await createHarness({ env: {} });
    try {
      const instructions = h.client.getInstructions() ?? "";
      assert.match(instructions, /confirm: true/);
      assert.match(instructions, /SCO_READ_ONLY/);
      assert.match(instructions, /sco_doctor/);
    } finally {
      await h.close();
    }
  });
});
