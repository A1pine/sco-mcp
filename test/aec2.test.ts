import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createHarness, textOf } from "./helpers/harness.js";

describe("aec2 tools", () => {
  it("lists clusters without extra flags", async () => {
    const h = await createHarness({ env: {} });
    try {
      await h.call("sco_aec2_cluster_list");
      assert.deepEqual(h.runner.lastRequest().argv, ["aec2", "clusters", "list"]);
    } finally {
      await h.close();
    }
  });

  it("describes the cluster from SCO_AEC2 by default", async () => {
    const h = await createHarness({ env: { SCO_AEC2: "cluster-1" } });
    try {
      await h.call("sco_aec2_cluster_describe");
      assert.deepEqual(h.runner.lastRequest().argv, [
        "aec2",
        "clusters",
        "describe",
        "--name=cluster-1",
      ]);
    } finally {
      await h.close();
    }
  });

  it("requires a cluster name when none is configured", async () => {
    const h = await createHarness({ env: {} });
    try {
      const result = await h.call("sco_aec2_cluster_describe");
      assert.equal(result.isError, true);
      assert.match(textOf(result), /SCO_AEC2/);
    } finally {
      await h.close();
    }
  });

  it("lists worker specs for the configured workspace and cluster", async () => {
    const h = await createHarness({
      env: { SCO_WORKSPACE: "ws-1", SCO_AEC2: "cluster-1" },
    });
    try {
      await h.call("sco_aec2_workerspec_list");
      assert.deepEqual(h.runner.lastRequest().argv, [
        "aec2",
        "clusters",
        "list-workerspec",
        "--workspace-name=ws-1",
        "--aec2-name=cluster-1",
      ]);
    } finally {
      await h.close();
    }
  });

  it("accepts explicit workspace and cluster overrides", async () => {
    const h = await createHarness({ env: {} });
    try {
      await h.call("sco_aec2_workerspec_list", {
        workspace: "ws-2",
        aec2Name: "cluster-2",
      });
      assert.deepEqual(h.runner.lastRequest().argv, [
        "aec2",
        "clusters",
        "list-workerspec",
        "--workspace-name=ws-2",
        "--aec2-name=cluster-2",
      ]);
    } finally {
      await h.close();
    }
  });

  it("forwards global profile flags", async () => {
    const h = await createHarness({ env: { SCO_PROFILE: "prod" } });
    try {
      await h.call("sco_aec2_cluster_list");
      assert.deepEqual(h.runner.lastRequest().argv, [
        "aec2",
        "clusters",
        "list",
        "--profile=prod",
      ]);
    } finally {
      await h.close();
    }
  });
});
