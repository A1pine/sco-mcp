import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ScoError, isScoError, toScoError } from "../src/cli/errors.js";
import { renderEnvPairs, renderStorageMount } from "../src/tools/sco-flags.js";

describe("ScoError", () => {
  it("renders the code, message and command context", () => {
    const error = new ScoError("SCO_EXIT", "command failed", {
      command: "sco acp jobs list",
    });
    const text = error.toDisplayString();
    assert.match(text, /SCO_EXIT/);
    assert.match(text, /command failed/);
    assert.match(text, /sco acp jobs list/);
  });

  it("normalizes unknown values into an internal error", () => {
    const error = toScoError("plain string");
    assert.ok(isScoError(error));
    assert.equal(error.code, "SCO_EXIT");
    assert.match(error.message, /plain string/);
  });

  it("passes ScoError instances through untouched", () => {
    const original = new ScoError("SCO_TIMEOUT", "slow");
    assert.equal(toScoError(original), original);
  });
});

describe("renderStorageMount", () => {
  it("renders volume:path and volume:subdir:path", () => {
    assert.equal(
      renderStorageMount({ volumeId: "vol-1", path: "/data" }),
      "vol-1:/data",
    );
    assert.equal(
      renderStorageMount({ volumeId: "vol-1", subdir: "datasets", path: "/data" }),
      "vol-1/datasets:/data",
    );
    assert.equal(
      renderStorageMount({ volumeId: "vol-1", subdir: "/datasets", path: "/data" }),
      "vol-1/datasets:/data",
    );
  });

  it("rejects separators inside the volume id and subdir", () => {
    for (const mount of [
      { volumeId: "vol:1", path: "/data" },
      { volumeId: "vol,1", path: "/data" },
      { volumeId: "vol-1", subdir: "a:b", path: "/data" },
    ]) {
      assert.throws(() => renderStorageMount(mount), ScoError);
    }
  });

  it("requires an absolute mount path", () => {
    assert.throws(
      () => renderStorageMount({ volumeId: "vol-1", path: "data" }),
      /absolute/,
    );
  });
});

describe("renderEnvPairs", () => {
  it("joins pairs and ignores an empty record", () => {
    assert.equal(renderEnvPairs({ A: "1", B: "2" }), "A=1,B=2");
    assert.equal(renderEnvPairs({}), undefined);
    assert.equal(renderEnvPairs(undefined), undefined);
  });

  it("rejects separators that would break the k:v list", () => {
    assert.throws(() => renderEnvPairs({ "A,B": "1" }), /must not contain/);
    assert.throws(() => renderEnvPairs({ "A:B": "1" }), /must not contain/);
    assert.throws(() => renderEnvPairs({ A: "1,2" }), /commas/);
  });
});
