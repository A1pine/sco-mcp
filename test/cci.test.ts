import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { describe, it } from "node:test";

import { createHarness, payloadOf, textOf } from "./helpers/harness.js";

const ENV = { SCO_WORKSPACE: "ws-1" };

const SPEC = {
  resourcePool: { name: "prod-cluster" },
  containers: [{ name: "main", image: "registry/app:1", cpu: 2 }],
  resourceSpec: { name: "N2lS.Ie.I60.1" },
} as const;

function flagValue(argv: string[], flag: string): string | undefined {
  const prefix = `${flag}=`;
  return argv.find((arg) => arg.startsWith(prefix))?.slice(prefix.length);
}

describe("cci app tools", () => {
  it("registers the CCI app tool set", async () => {
    const h = await createHarness({ env: ENV });
    try {
      const names = await h.toolNames();
      for (const name of [
        "sco_cci_app_create",
        "sco_cci_app_list",
        "sco_cci_app_describe",
        "sco_cci_app_update",
        "sco_cci_app_start",
        "sco_cci_app_stop",
        "sco_cci_app_delete",
      ]) {
        assert.ok(names.includes(name), `missing tool ${name}`);
      }
    } finally {
      await h.close();
    }
  });

  it("lists apps with filters (table output, no -o)", async () => {
    const h = await createHarness({ env: ENV, handler: () => ({ stdout: "[]" }) });
    try {
      await h.call("sco_cci_app_list", {
        keyword: "alice",
        aec2Name: "cluster-1",
        state: "RUNNING",
        pageToken: 3,
        pageSize: 100,
      });
      assert.deepEqual(h.runner.lastRequest().argv, [
        "cci",
        "apps",
        "list",
        "--workspace-name=ws-1",
        "--keyword=alice",
        "--aec2-name=cluster-1",
        "--state=RUNNING",
        "--page-token=3",
        "--page-size=100",
      ]);
    } finally {
      await h.close();
    }
  });

  it("describes an app as JSON by default", async () => {
    const h = await createHarness({
      env: ENV,
      handler: () => ({ stdout: '{"name":"app-1"}' }),
    });
    try {
      const result = await h.call("sco_cci_app_describe", { appName: "app-1" });
      assert.deepEqual(h.runner.lastRequest().argv, [
        "cci",
        "apps",
        "describe",
        "--workspace-name=ws-1",
        "--format=json",
        "app-1",
      ]);
      assert.deepEqual(payloadOf(result).json, { name: "app-1" });
    } finally {
      await h.close();
    }
  });

  it("does not JSON-parse YAML output", async () => {
    const h = await createHarness({
      env: ENV,
      handler: () => ({ stdout: "name: app-1\n" }),
    });
    try {
      const result = await h.call("sco_cci_app_describe", {
        appName: "app-1",
        format: "yaml",
      });
      assert.equal(payloadOf(result).json, undefined);
      assert.match(textOf(result), /name: app-1/);
    } finally {
      await h.close();
    }
  });

  it("creates an app from an existing config file", async () => {
    const h = await createHarness({ env: ENV });
    try {
      const blocked = await h.call("sco_cci_app_create", {
        appName: "app-1",
        configPath: "./config.yaml",
      });
      assert.equal(blocked.isError, true);
      assert.match(textOf(blocked), /SCO_CONFIRM_REQUIRED/);
      assert.equal(h.runner.requests.length, 0);

      await h.call("sco_cci_app_create", {
        appName: "app-1",
        configPath: "./config.yaml",
        ports: [1002, 1003],
        confirm: true,
      });
      assert.deepEqual(h.runner.lastRequest().argv, [
        "cci",
        "apps",
        "create",
        "--workspace-name=ws-1",
        "--config=./config.yaml",
        "--ports=1002,1003",
        "app-1",
      ]);
    } finally {
      await h.close();
    }
  });

  it("renders a structured spec into a temporary config file", async () => {
    let observed: { path: string; contents: string } | undefined;
    const h = await createHarness({
      env: ENV,
      handler: (request) => {
        const path = flagValue(request.argv, "--config");
        assert.ok(path, "expected a --config flag");
        observed = { path, contents: readFileSync(path, "utf8") };
        return {};
      },
    });
    try {
      await h.call("sco_cci_app_create", {
        appName: "app-1",
        spec: SPEC,
        confirm: true,
      });
      assert.ok(observed, "handler should have observed the config file");
      assert.match(observed.contents, /resource_pool:/);
      assert.match(observed.contents, /image_path: "registry\/app:1"/);
      assert.equal(existsSync(observed.path), false, "temp file must be removed");
    } finally {
      await h.close();
    }
  });

  it("rejects creating without exactly one config source", async () => {
    const h = await createHarness({ env: ENV });
    try {
      for (const args of [
        { appName: "app-1", confirm: true },
        { appName: "app-1", configPath: "c.yaml", spec: SPEC, confirm: true },
      ]) {
        const result = await h.call("sco_cci_app_create", args);
        assert.equal(result.isError, true);
        assert.match(textOf(result), /exactly one of configPath or spec/);
      }
      assert.equal(h.runner.requests.length, 0);
    } finally {
      await h.close();
    }
  });

  it("shows the rendered YAML on dry-run", async () => {
    const h = await createHarness({ env: ENV });
    try {
      const result = await h.call("sco_cci_app_create", {
        spec: SPEC,
        confirm: true,
        dryRun: true,
      });
      assert.equal(payloadOf(result).dryRun, true);
      assert.match(textOf(result), /generated config/);
      assert.match(textOf(result), /resource_pool:/);
    } finally {
      await h.close();
    }
  });

  it("updates exactly one property per call", async () => {
    const h = await createHarness({ env: ENV });
    try {
      const tooMany = await h.call("sco_cci_app_update", {
        appName: "app-1",
        replicas: 2,
        ports: [80],
        confirm: true,
      });
      assert.equal(tooMany.isError, true);
      assert.match(textOf(tooMany), /exactly one of replicas, displayName, ports/);

      const none = await h.call("sco_cci_app_update", {
        appName: "app-1",
        confirm: true,
      });
      assert.equal(none.isError, true);

      await h.call("sco_cci_app_update", {
        appName: "app-1",
        replicas: 2,
        confirm: true,
      });
      assert.deepEqual(h.runner.lastRequest().argv, [
        "cci",
        "apps",
        "update",
        "--workspace-name=ws-1",
        "--replicas=2",
        "app-1",
      ]);
    } finally {
      await h.close();
    }
  });

  it("rejects empty port updates and sends a nonempty port list", async () => {
    const h = await createHarness({ env: ENV });
    try {
      for (const dryRun of [true, false]) {
        const result = await h.call("sco_cci_app_update", {
          appName: "app-1",
          ports: [],
          confirm: true,
          dryRun,
        });
        assert.equal(result.isError, true);
        assert.match(textOf(result), /ports must contain at least one port/);
        assert.equal(h.runner.requests.length, 0);
      }

      const result = await h.call("sco_cci_app_update", {
        appName: "app-1",
        ports: [80, 443],
        confirm: true,
      });
      assert.equal(payloadOf(result).exitCode, 0);
      assert.equal(flagValue(h.runner.lastRequest().argv, "--ports"), "80,443");
    } finally {
      await h.close();
    }
  });

  it("requires confirmation for start and stop", async () => {
    const h = await createHarness({ env: ENV });
    try {
      for (const tool of ["sco_cci_app_start", "sco_cci_app_stop"]) {
        const result = await h.call(tool, { appName: "app-1" });
        assert.equal(result.isError, true);
        assert.match(textOf(result), /SCO_CONFIRM_REQUIRED/);
      }
      assert.equal(h.runner.requests.length, 0);

      await h.call("sco_cci_app_start", { appName: "app-1", confirm: true });
      assert.deepEqual(h.runner.lastRequest().argv, [
        "cci",
        "apps",
        "start",
        "--workspace-name=ws-1",
        "app-1",
      ]);
    } finally {
      await h.close();
    }
  });

  it("deletes multiple apps in one call", async () => {
    const h = await createHarness({ env: ENV });
    try {
      const result = await h.call("sco_cci_app_delete", {
        appNames: ["app-1", "app-2"],
        confirm: true,
      });
      assert.notEqual(result.isError, true);
      assert.deepEqual(h.runner.lastRequest().argv, [
        "cci",
        "apps",
        "delete",
        "--workspace-name=ws-1",
        "app-1",
        "app-2",
      ]);
    } finally {
      await h.close();
    }
  });

  it("is blocked in read-only mode", async () => {
    const h = await createHarness({ env: { ...ENV, SCO_READ_ONLY: "1" } });
    try {
      const result = await h.call("sco_cci_app_create", {
        appName: "app-1",
        configPath: "c.yaml",
        confirm: true,
      });
      assert.equal(result.isError, true);
      assert.match(textOf(result), /SCO_READ_ONLY/);
      assert.equal(h.runner.requests.length, 0);
    } finally {
      await h.close();
    }
  });
});
