import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ScoError } from "../src/cli/errors.js";
import {
  DEFAULT_MAX_OUTPUT_BYTES,
  DEFAULT_TIMEOUT_MS,
  globalFlags,
  loadConfig,
  parseBoolean,
  parsePositiveInt,
  resolveAec2,
  resolveWorkspace,
} from "../src/config.js";

describe("parseBoolean", () => {
  it("accepts the documented true spellings", () => {
    for (const value of ["1", "true", "TRUE", "yes", "on"]) {
      assert.equal(parseBoolean(value, false), true);
    }
  });

  it("accepts the documented false spellings", () => {
    for (const value of ["0", "false", "no", "off", ""]) {
      assert.equal(parseBoolean(value, true), false);
    }
  });

  it("falls back when unset", () => {
    assert.equal(parseBoolean(undefined, true), true);
    assert.equal(parseBoolean(undefined, false), false);
  });

  it("rejects garbage values", () => {
    assert.throws(
      () => parseBoolean("maybe", false),
      (error: unknown) =>
        error instanceof ScoError && error.code === "SCO_INVALID_ARGS",
    );
  });
});

describe("parsePositiveInt", () => {
  it("returns the fallback for empty input", () => {
    assert.equal(parsePositiveInt(undefined, 42, "X"), 42);
    assert.equal(parsePositiveInt("  ", 42, "X"), 42);
  });

  it("parses integers", () => {
    assert.equal(parsePositiveInt("1500", 42, "X"), 1500);
  });

  it("rejects zero, negatives, floats and text", () => {
    for (const value of ["0", "-1", "1.5", "abc"]) {
      assert.throws(
        () => parsePositiveInt(value, 42, "X"),
        (error: unknown) =>
          error instanceof ScoError && error.code === "SCO_INVALID_ARGS",
      );
    }
  });
});

describe("loadConfig", () => {
  it("applies defaults for an empty environment", () => {
    const config = loadConfig({});
    assert.equal(config.bin, "sco");
    assert.equal(config.timeoutMs, DEFAULT_TIMEOUT_MS);
    assert.equal(config.maxOutputBytes, DEFAULT_MAX_OUTPUT_BYTES);
    assert.equal(config.readOnly, false);
    assert.equal(config.allowRaw, true);
    assert.equal(config.workspace, undefined);
  });

  it("reads every supported variable", () => {
    const config = loadConfig({
      SCO_BIN: "/opt/sco/bin/sco",
      SCO_WORKSPACE: " ws-1 ",
      SCO_AEC2: "cluster-1",
      SCO_PROFILE: "prod",
      SCO_SUBSCRIPTION: "sub-1",
      SCO_RESOURCE_GROUP: "rg-1",
      SCO_TIMEOUT_MS: "9000",
      SCO_MAX_OUTPUT_BYTES: "2048",
      SCO_READ_ONLY: "true",
      SCO_ALLOW_RAW: "off",
    });
    assert.deepEqual(config, {
      bin: "/opt/sco/bin/sco",
      workspace: "ws-1",
      aec2: "cluster-1",
      profile: "prod",
      subscription: "sub-1",
      resourceGroup: "rg-1",
      timeoutMs: 9000,
      maxOutputBytes: 2048,
      readOnly: true,
      allowRaw: false,
    });
  });

  it("treats blank strings as unset for identifiers", () => {
    const config = loadConfig({ SCO_WORKSPACE: "   ", SCO_PROFILE: "" });
    assert.equal(config.workspace, undefined);
    assert.equal(config.profile, undefined);
  });
});

describe("globalFlags", () => {
  it("omits unset values and honours profile overrides", () => {
    const config = loadConfig({ SCO_PROFILE: "staging", SCO_SUBSCRIPTION: "s1" });
    assert.deepEqual(globalFlags(config), {
      profile: "staging",
      subscription: "s1",
      "resource-group": undefined,
    });
    assert.deepEqual(globalFlags(config, { profile: "prod" }), {
      profile: "prod",
      subscription: "s1",
      "resource-group": undefined,
    });
  });
});

describe("resolveWorkspace / resolveAec2", () => {
  it("prefers the explicit argument", () => {
    const config = loadConfig({ SCO_WORKSPACE: "env-ws", SCO_AEC2: "env-aec2" });
    assert.equal(resolveWorkspace(config, "explicit-ws"), "explicit-ws");
    assert.equal(resolveAec2(config, "explicit-aec2"), "explicit-aec2");
  });

  it("falls back to the environment default", () => {
    const config = loadConfig({ SCO_WORKSPACE: "env-ws", SCO_AEC2: "env-aec2" });
    assert.equal(resolveWorkspace(config), "env-ws");
    assert.equal(resolveAec2(config), "env-aec2");
  });

  it("explains how to fix a missing value", () => {
    const config = loadConfig({});
    assert.throws(() => resolveWorkspace(config), /SCO_WORKSPACE/);
    assert.throws(() => resolveAec2(config), /SCO_AEC2/);
  });
});
