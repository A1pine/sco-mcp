import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { buildArgs, buildCommand, toFlagName } from "../src/cli/args.js";

describe("toFlagName", () => {
  it("converts camelCase to kebab-case", () => {
    assert.equal(toFlagName("jobName"), "job-name");
    assert.equal(toFlagName("workspaceName"), "workspace-name");
    assert.equal(toFlagName("dirPath"), "dir-path");
  });

  it("normalizes snake_case and spaces", () => {
    assert.equal(toFlagName("worker_spec"), "worker-spec");
    assert.equal(toFlagName("worker spec"), "worker-spec");
  });

  it("leaves kebab-case untouched", () => {
    assert.equal(toFlagName("container-image-url"), "container-image-url");
    assert.equal(toFlagName("--page-size"), "page-size");
  });

  it("keeps trailing digits attached", () => {
    assert.equal(toFlagName("vpcId"), "vpc-id");
    assert.equal(toFlagName("retryTimes2"), "retry-times2");
  });
});

describe("buildArgs", () => {
  it("returns an empty array for no input", () => {
    assert.deepEqual(buildArgs(), []);
    assert.deepEqual(buildArgs({}), []);
  });

  it("skips undefined, null and false flags", () => {
    assert.deepEqual(
      buildArgs({
        flags: { alpha: undefined, beta: null, gamma: false, delta: "x" },
      }),
      ["--delta=x"],
    );
  });

  it("emits bare flags for true", () => {
    assert.deepEqual(buildArgs({ flags: { follow: true } }), ["--follow"]);
  });

  it("joins arrays with commas", () => {
    assert.deepEqual(
      buildArgs({ flags: { ports: ["1002", "1003"], retryTimes: [1, 2] } }),
      ["--ports=1002,1003", "--retry-times=1,2"],
    );
  });

  it("skips empty arrays", () => {
    assert.deepEqual(buildArgs({ flags: { ports: [] } }), []);
  });

  it("keeps explicit empty strings", () => {
    assert.deepEqual(buildArgs({ flags: { keyword: "" } }), ["--keyword="]);
  });

  it("renders numbers without separators", () => {
    assert.deepEqual(buildArgs({ flags: { workerNodes: 1000000 } }), [
      "--worker-nodes=1000000",
    ]);
  });

  it("appends positionals after flags", () => {
    assert.deepEqual(
      buildArgs({
        flags: { workspaceName: "ws" },
        positional: ["job-1", "job-2"],
      }),
      ["--workspace-name=ws", "job-1", "job-2"],
    );
  });

  it("preserves insertion order of flags", () => {
    assert.deepEqual(
      buildArgs({ flags: { zeta: "1", alpha: "2", mike: "3" } }),
      ["--zeta=1", "--alpha=2", "--mike=3"],
    );
  });

  it("passes through short flags verbatim", () => {
    assert.deepEqual(buildArgs({ flags: { "-o": "json" } }), ["-o=json"]);
  });
});

describe("buildCommand", () => {
  it("prefixes the command path", () => {
    assert.deepEqual(
      buildCommand(["acp", "jobs", "describe"], {
        flags: { workspaceName: "ws", format: "json" },
        positional: ["job-id"],
      }),
      [
        "acp",
        "jobs",
        "describe",
        "--workspace-name=ws",
        "--format=json",
        "job-id",
      ],
    );
  });
});
