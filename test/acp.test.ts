import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createHarness, payloadOf, textOf } from "./helpers/harness.js";

const ENV = { SCO_WORKSPACE: "ws-1", SCO_AEC2: "cluster-1" };

const CREATE_ARGS = {
  jobName: "train-1",
  image: "registry.example.com/ns/torch:2.4",
  trainingFramework: "pytorch",
  workerNodes: 2,
  workerSpec: "gpu-8x-a100",
  command: "cd /workspace && python train.py",
} as const;

describe("acp job tools", () => {
  it("registers the ACP job tool set", async () => {
    const h = await createHarness({ env: ENV });
    try {
      const names = await h.toolNames();
      for (const name of [
        "sco_acp_job_create",
        "sco_acp_job_list",
        "sco_acp_job_describe",
        "sco_acp_job_workers",
        "sco_acp_job_logs",
        "sco_acp_job_copy",
        "sco_acp_job_start",
        "sco_acp_job_stop",
        "sco_acp_job_delete",
      ]) {
        assert.ok(names.includes(name), `missing tool ${name}`);
      }
    } finally {
      await h.close();
    }
  });

  it("builds a full create command from structured input", async () => {
    const h = await createHarness({
      env: ENV,
      handler: () => ({ stdout: '{"job_id":"j-1"}' }),
    });
    try {
      const result = await h.call("sco_acp_job_create", {
        ...CREATE_ARGS,
        priority: "HIGH",
        quotaType: "spot",
        storageMounts: [
          { volumeId: "vol-1", subdir: "datasets", path: "/data" },
          { volumeId: "vol-2", path: "/checkpoints" },
        ],
        env: { WANDB_MODE: "offline", RANK: "0" },
        enableFaultTolerance: true,
        retryTimes: 3,
        confirm: true,
      });
      assert.deepEqual(h.runner.lastRequest().argv, [
        "acp",
        "jobs",
        "create",
        "--workspace-name=ws-1",
        "--aec2-name=cluster-1",
        "--job-name=train-1",
        "--container-image-url=registry.example.com/ns/torch:2.4",
        "--training-framework=pytorch",
        "--worker-nodes=2",
        "--worker-spec=gpu-8x-a100",
        "--command=cd /workspace && python train.py",
        "--priority=HIGH",
        "--quota-type=spot",
        "--storage-mount=vol-1/datasets:/data,vol-2:/checkpoints",
        "--env=WANDB_MODE=offline,RANK=0",
        "--enable-fault-tolerance",
        "--retry-times=3",
      ]);
      assert.deepEqual(payloadOf(result).json, { job_id: "j-1" });
    } finally {
      await h.close();
    }
  });

  it("passes zero retries to the CLI without enabling fault tolerance", async () => {
    const h = await createHarness({ env: ENV });
    try {
      for (const enableFaultTolerance of [undefined, false]) {
        const result = await h.call("sco_acp_job_create", {
          ...CREATE_ARGS,
          enableFaultTolerance,
          retryTimes: 0,
          confirm: true,
        });
        assert.equal(result.isError, undefined);
        const { argv } = h.runner.lastRequest();
        assert.ok(argv.includes("--retry-times=0"));
        assert.ok(!argv.includes("--enable-fault-tolerance"));
      }
    } finally {
      await h.close();
    }
  });

  it("refuses to create without confirmation and never invokes the CLI", async () => {
    const h = await createHarness({ env: ENV });
    try {
      const result = await h.call("sco_acp_job_create", CREATE_ARGS);
      assert.equal(result.isError, true);
      assert.match(textOf(result), /SCO_CONFIRM_REQUIRED/);
      assert.equal(h.runner.requests.length, 0);
    } finally {
      await h.close();
    }
  });

  it("is blocked entirely in read-only mode even with confirmation", async () => {
    const h = await createHarness({ env: { ...ENV, SCO_READ_ONLY: "1" } });
    try {
      const result = await h.call("sco_acp_job_create", {
        ...CREATE_ARGS,
        confirm: true,
      });
      assert.equal(result.isError, true);
      assert.match(textOf(result), /SCO_READ_ONLY/);
      assert.equal(h.runner.requests.length, 0);
    } finally {
      await h.close();
    }
  });

  it("supports dry-run for create", async () => {
    const h = await createHarness({ env: ENV });
    try {
      const result = await h.call("sco_acp_job_create", {
        ...CREATE_ARGS,
        confirm: true,
        dryRun: true,
      });
      assert.equal(payloadOf(result).dryRun, true);
      assert.match(textOf(result), /dry run/);
      assert.equal(h.runner.lastRequest().dryRun, true);
    } finally {
      await h.close();
    }
  });

  it("previews a mutation without confirmation", async () => {
    const h = await createHarness({ env: ENV });
    try {
      const result = await h.call("sco_acp_job_create", {
        ...CREATE_ARGS,
        dryRun: true,
      });
      assert.equal(result.isError, undefined);
      assert.equal(payloadOf(result).dryRun, true);
      assert.match(textOf(result), /acp jobs create/);
      assert.equal(h.runner.lastRequest().dryRun, true);
    } finally {
      await h.close();
    }
  });

  it("allows a preview even in read-only mode", async () => {
    const h = await createHarness({ env: { ...ENV, SCO_READ_ONLY: "1" } });
    try {
      const result = await h.call("sco_acp_job_create", {
        ...CREATE_ARGS,
        dryRun: true,
      });
      assert.equal(result.isError, undefined);
      assert.match(textOf(result), /acp jobs create/);
    } finally {
      await h.close();
    }
  });

  it("passes list filters and requests JSON", async () => {
    const h = await createHarness({ env: ENV });
    try {
      await h.call("sco_acp_job_list", {
        pageSize: 50,
        pageToken: 2,
        state: "RUNNING",
        userName: "alice",
        createdAfter: "2026-01-01T00:00:00+08:00",
      });
      assert.deepEqual(h.runner.lastRequest().argv, [
        "acp",
        "jobs",
        "list",
        "--workspace-name=ws-1",
        "--page-size=50",
        "--page-token=2",
        "--state=RUNNING",
        "--user-name=alice",
        "--created-after=2026-01-01T00:00:00+08:00",
        "-o=json",
      ]);
    } finally {
      await h.close();
    }
  });

  it("describes a job by positional id", async () => {
    const h = await createHarness({ env: ENV });
    try {
      await h.call("sco_acp_job_describe", { jobId: "job-42" });
      assert.deepEqual(h.runner.lastRequest().argv, [
        "acp",
        "jobs",
        "describe",
        "--workspace-name=ws-1",
        "--format=json",
        "job-42",
      ]);
    } finally {
      await h.close();
    }
  });

  it("fetches logs without entering follow mode", async () => {
    const h = await createHarness({ env: ENV });
    try {
      await h.call("sco_acp_job_logs", {
        jobId: "job-42",
        workerName: "master-0",
        containerName: "main",
      });
      const argv = h.runner.lastRequest().argv;
      assert.deepEqual(argv, [
        "acp",
        "jobs",
        "stream-logs",
        "--workspace-name=ws-1",
        "--worker-name=master-0",
        "--container-name=main",
        "job-42",
      ]);
      assert.ok(!argv.includes("--follow"));
      assert.equal(h.runner.requests.length, 1);
    } finally {
      await h.close();
    }
  });

  it("uses the legacy container flag when the CLI rejects the current spelling", async () => {
    const h = await createHarness({
      env: ENV,
      handler: ({ argv }) =>
        argv.includes("--container-name=main")
          ? { exitCode: 1, stderr: "Error: unknown flag: --container-name\nUsage: stream-logs" }
          : { stdout: "training started\n" },
    });
    try {
      const result = await h.call("sco_acp_job_logs", { jobId: "job-42", containerName: "main" });
      assert.equal(result.isError, undefined);
      assert.equal(payloadOf(result).stdout, "training started\n");
      assert.deepEqual(h.runner.requests.map(({ argv }) => argv.at(-2)), [
        "--container-name=main",
        "--container_name=main",
      ]);
    } finally {
      await h.close();
    }
  });

  it("does not retry named log requests when the failure has another cause", async () => {
    const h = await createHarness({
      env: ENV,
      handler: () => ({ exitCode: 1, stderr: "Error: 403 Forbidden" }),
    });
    try {
      const result = await h.call("sco_acp_job_logs", { jobId: "job-42", containerName: "main" });
      assert.equal(result.isError, true);
      assert.equal(payloadOf(result).stderr, "Error: 403 Forbidden");
      assert.equal(h.runner.requests.length, 1);
    } finally {
      await h.close();
    }
  });

  it("omits the container flag when using the default container", async () => {
    const h = await createHarness({ env: ENV });
    try {
      const result = await h.call("sco_acp_job_logs", { jobId: "job-42" });
      assert.equal(result.isError, undefined);
      assert.deepEqual(h.runner.lastRequest().argv, [
        "acp",
        "jobs",
        "stream-logs",
        "--workspace-name=ws-1",
        "job-42",
      ]);
    } finally {
      await h.close();
    }
  });

  it("requires confirmation for stop/start/delete", async () => {
    const h = await createHarness({ env: ENV });
    try {
      for (const tool of [
        "sco_acp_job_stop",
        "sco_acp_job_start",
        "sco_acp_job_delete",
      ]) {
        const result = await h.call(tool, { jobId: "job-42" });
        assert.equal(result.isError, true, `${tool} should require confirmation`);
        assert.match(textOf(result), /SCO_CONFIRM_REQUIRED/);
      }
      assert.equal(h.runner.requests.length, 0);

      await h.call("sco_acp_job_stop", { jobId: "job-42", confirm: true });
      assert.deepEqual(h.runner.lastRequest().argv, [
        "acp",
        "jobs",
        "stop",
        "--workspace-name=ws-1",
        "job-42",
      ]);
    } finally {
      await h.close();
    }
  });

  it("explains how to supply a missing workspace", async () => {
    const h = await createHarness({ env: {} });
    try {
      const result = await h.call("sco_acp_job_list");
      assert.equal(result.isError, true);
      assert.match(textOf(result), /SCO_WORKSPACE/);
    } finally {
      await h.close();
    }
  });

  it("rejects invalid storage mounts before invoking the CLI", async () => {
    const h = await createHarness({ env: ENV });
    try {
      const result = await h.call("sco_acp_job_create", {
        ...CREATE_ARGS,
        confirm: true,
        storageMounts: [{ volumeId: "vol-1", path: "relative/path" }],
      });
      assert.equal(result.isError, true);
      assert.match(textOf(result), /absolute/);
      assert.equal(h.runner.requests.length, 0);
    } finally {
      await h.close();
    }
  });

  it("rejects env values containing commas, which would corrupt the flag", async () => {
    const h = await createHarness({ env: ENV });
    try {
      const result = await h.call("sco_acp_job_create", {
        ...CREATE_ARGS,
        confirm: true,
        env: { CUDA_VISIBLE_DEVICES: "0,1" },
      });
      assert.equal(result.isError, true);
      assert.match(textOf(result), /commas/);
      assert.equal(h.runner.requests.length, 0);
    } finally {
      await h.close();
    }
  });

  it("rejects fault-tolerance options without fault tolerance", async () => {
    const h = await createHarness({ env: ENV });
    try {
      for (const extra of [
        { enableAnomalyDetection: true },
        { retryTimes: 2 },
      ]) {
        const result = await h.call("sco_acp_job_create", {
          ...CREATE_ARGS,
          ...extra,
          confirm: true,
        });
        assert.equal(result.isError, true);
        assert.match(textOf(result), /requires enableFaultTolerance: true/);
      }
      assert.equal(h.runner.requests.length, 0);
    } finally {
      await h.close();
    }
  });

  it("shapes configuration failures as structured errors", async () => {
    const h = await createHarness({ env: {} });
    try {
      const result = await h.call("sco_acp_job_list");
      assert.equal(result.isError, true);
      const payload = payloadOf(result);
      assert.equal(payload.errorCode, "SCO_INVALID_ARGS");
      assert.equal(payload.exitCode, -1);
      assert.match(textOf(result), /SCO_WORKSPACE/);
    } finally {
      await h.close();
    }
  });
});
