import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createHarness, textOf } from "./helpers/harness.js";

describe("ccr tools", () => {
  it("registers the CCR tool set", async () => {
    const h = await createHarness({ env: {} });
    try {
      const names = await h.toolNames();
      for (const name of [
        "sco_ccr_image_list",
        "sco_ccr_namespace_list",
        "sco_ccr_namespace_get",
        "sco_ccr_build_create",
        "sco_ccr_build_list",
        "sco_ccr_build_get",
        "sco_ccr_build_log",
        "sco_ccr_label_list",
        "sco_ccr_label_get",
        "sco_ccr_label_update",
      ]) {
        assert.ok(names.includes(name), `missing tool ${name}`);
      }
    } finally {
      await h.close();
    }
  });

  it("lists private images by default and public ones on request", async () => {
    const h = await createHarness({ env: {} });
    try {
      await h.call("sco_ccr_image_list", {});
      assert.deepEqual(h.runner.lastRequest().argv, ["ccr", "images", "list"]);

      await h.call("sco_ccr_image_list", { publicOnly: true });
      assert.deepEqual(h.runner.lastRequest().argv, [
        "ccr",
        "images",
        "list",
        "-p",
      ]);
    } finally {
      await h.close();
    }
  });

  it("gets a namespace by name", async () => {
    const h = await createHarness({ env: {} });
    try {
      await h.call("sco_ccr_namespace_get", { name: "cli-dev" });
      assert.deepEqual(h.runner.lastRequest().argv, [
        "ccr",
        "namespaces",
        "get",
        "cli-dev",
      ]);
    } finally {
      await h.close();
    }
  });

  it("creates a build with an optional context", async () => {
    const h = await createHarness({ env: {} });
    try {
      const blocked = await h.call("sco_ccr_build_create", {
        namespace: "cli-dev",
        dockerfile: "./Dockerfile",
        tag: "test:v1",
      });
      assert.equal(blocked.isError, true);
      assert.match(textOf(blocked), /SCO_CONFIRM_REQUIRED/);

      await h.call("sco_ccr_build_create", {
        namespace: "cli-dev",
        dockerfile: "./Dockerfile",
        tag: "test:v1",
        context: "./demo",
        confirm: true,
      });
      assert.deepEqual(h.runner.lastRequest().argv, [
        "ccr",
        "builds",
        "create",
        "-n=cli-dev",
        "-f=./Dockerfile",
        "-t=test:v1",
        "-c=./demo",
      ]);
    } finally {
      await h.close();
    }
  });

  it("lists builds in a namespace", async () => {
    const h = await createHarness({ env: {} });
    try {
      await h.call("sco_ccr_build_list", { namespace: "cli-dev" });
      assert.deepEqual(h.runner.lastRequest().argv, [
        "ccr",
        "builds",
        "list",
        "-n=cli-dev",
      ]);
    } finally {
      await h.close();
    }
  });

  it("passes the build id positionally for get and log", async () => {
    const h = await createHarness({
      env: {},
      handler: (request) =>
        request.argv[2] === "log" ? { stdout: "#1 building\n#1 done" } : {},
    });
    try {
      await h.call("sco_ccr_build_get", {
        namespace: "cli-dev",
        buildId: "b-1",
      });
      assert.deepEqual(h.runner.lastRequest().argv, [
        "ccr",
        "builds",
        "get",
        "-n=cli-dev",
        "b-1",
      ]);

      const result = await h.call("sco_ccr_build_log", {
        namespace: "cli-dev",
        buildId: "b-1",
      });
      assert.deepEqual(h.runner.lastRequest().argv, [
        "ccr",
        "builds",
        "log",
        "-n=cli-dev",
        "b-1",
      ]);
      assert.match(textOf(result), /#1 building/);
    } finally {
      await h.close();
    }
  });

  it("gets labels for one image", async () => {
    const h = await createHarness({ env: {} });
    try {
      await h.call("sco_ccr_label_get", {
        namespace: "cli-dev",
        imageName: "test",
      });
      assert.deepEqual(h.runner.lastRequest().argv, [
        "ccr",
        "labels",
        "get",
        "-n=cli-dev",
        "test",
      ]);
    } finally {
      await h.close();
    }
  });

  it("sends only the supplied label dimensions using the portable chip alias", async () => {
    const h = await createHarness({ env: {} });
    try {
      await h.call("sco_ccr_label_update", {
        namespace: "cli-dev",
        imageName: "test",
        tags: { chip: ["gpu", "cpu"], os: ["ubuntu20"], products: ["acp", "ams"] },
        confirm: true,
      });
      assert.deepEqual(h.runner.lastRequest().argv, [
        "ccr",
        "labels",
        "update",
        "-n=cli-dev",
        "-c=gpu,cpu",
        "--os=ubuntu20",
        "--products=acp,ams",
        "test",
      ]);
    } finally {
      await h.close();
    }
  });

  it("rejects label updates without any dimension", async () => {
    const h = await createHarness({ env: {} });
    try {
      const result = await h.call("sco_ccr_label_update", {
        namespace: "cli-dev",
        imageName: "test",
        tags: {},
        confirm: true,
      });
      assert.equal(result.isError, true);
      assert.match(textOf(result), /at least one label dimension/);
      assert.equal(h.runner.requests.length, 0);
    } finally {
      await h.close();
    }
  });
});
