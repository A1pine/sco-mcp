import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createHarness, textOf } from "./helpers/harness.js";

describe("afs tools", () => {
  it("registers the AFS tool set", async () => {
    const h = await createHarness({ env: {} });
    try {
      const names = await h.toolNames();
      for (const name of [
        "sco_afs_volume_list",
        "sco_afs_volume_ls",
        "sco_afs_dir_quota_list",
        "sco_afs_dir_quota_create",
        "sco_afs_dir_quota_update",
        "sco_afs_dir_quota_delete",
        "sco_afs_dir_acl_list",
        "sco_afs_dir_acl_create",
      ]) {
        assert.ok(names.includes(name), `missing tool ${name}`);
      }
    } finally {
      await h.close();
    }
  });

  it("lists all volumes or one volume", async () => {
    const h = await createHarness({ env: {} });
    try {
      await h.call("sco_afs_volume_list");
      assert.deepEqual(h.runner.lastRequest().argv, ["afs", "volume", "list"]);

      await h.call("sco_afs_volume_list", { volumeId: "vol-1" });
      assert.deepEqual(h.runner.lastRequest().argv, [
        "afs",
        "volume",
        "list",
        "-i=vol-1",
      ]);
    } finally {
      await h.close();
    }
  });

  it("lists directories under a path", async () => {
    const h = await createHarness({ env: {} });
    try {
      await h.call("sco_afs_volume_ls", { volumeId: "vol-1", dirPath: "/project" });
      assert.deepEqual(h.runner.lastRequest().argv, [
        "afs",
        "volume",
        "ls",
        "-i=vol-1",
        "-d=/project",
      ]);
    } finally {
      await h.close();
    }
  });

  it("lists quotas with and without a directory filter", async () => {
    const h = await createHarness({ env: {} });
    try {
      await h.call("sco_afs_dir_quota_list", { volumeId: "vol-1" });
      assert.deepEqual(h.runner.lastRequest().argv, [
        "afs",
        "dir-quota",
        "list",
        "-i=vol-1",
      ]);

      await h.call("sco_afs_dir_quota_list", {
        volumeId: "vol-1",
        dirPath: "/project",
      });
      assert.deepEqual(h.runner.lastRequest().argv, [
        "afs",
        "dir-quota",
        "list",
        "-i=vol-1",
        "-d=/project",
      ]);
    } finally {
      await h.close();
    }
  });

  it("creates a quota with files and capacity", async () => {
    const h = await createHarness({ env: {} });
    try {
      const blocked = await h.call("sco_afs_dir_quota_create", {
        volumeId: "vol-1",
        dirPath: "/project",
        files: 100000,
        capacity: 1024,
      });
      assert.equal(blocked.isError, true);
      assert.match(textOf(blocked), /SCO_CONFIRM_REQUIRED/);

      await h.call("sco_afs_dir_quota_create", {
        volumeId: "vol-1",
        dirPath: "/project",
        files: 100000,
        capacity: 1024,
        confirm: true,
      });
      assert.deepEqual(h.runner.lastRequest().argv, [
        "afs",
        "dir-quota",
        "create",
        "-i=vol-1",
        "-d=/project",
        "--files=100000",
        "--capacity=1024",
      ]);
    } finally {
      await h.close();
    }
  });

  it("rejects quota rules without a limit", async () => {
    const h = await createHarness({ env: {} });
    try {
      for (const files of [undefined, 0]) {
        const result = await h.call("sco_afs_dir_quota_update", {
          volumeId: "vol-1",
          dirPath: "/project",
          files,
          confirm: true,
        });
        assert.equal(result.isError, true);
        assert.match(textOf(result), /files and\/or capacity/);
      }
      assert.equal(h.runner.requests.length, 0);
    } finally {
      await h.close();
    }
  });

  it("deletes a quota rule", async () => {
    const h = await createHarness({ env: {} });
    try {
      await h.call("sco_afs_dir_quota_delete", {
        volumeId: "vol-1",
        dirPath: "/project",
        confirm: true,
      });
      assert.deepEqual(h.runner.lastRequest().argv, [
        "afs",
        "dir-quota",
        "delete",
        "-i=vol-1",
        "-d=/project",
      ]);
    } finally {
      await h.close();
    }
  });

  it("lists ACL rules", async () => {
    const h = await createHarness({ env: {} });
    try {
      await h.call("sco_afs_dir_acl_list", { volumeId: "vol-1" });
      assert.deepEqual(h.runner.lastRequest().argv, [
        "afs",
        "dir-acl",
        "list",
        "-i=vol-1",
      ]);
    } finally {
      await h.close();
    }
  });

  it("grants ACLs to multiple users or to everyone", async () => {
    const h = await createHarness({ env: {} });
    try {
      await h.call("sco_afs_dir_acl_create", {
        volumeId: "vol-1",
        dirPath: "/project",
        permission: "rw",
        users: ["u-1", "u-2"],
        groups: ["g-1"],
        confirm: true,
      });
      assert.deepEqual(h.runner.lastRequest().argv, [
        "afs",
        "dir-acl",
        "create",
        "-i=vol-1",
        "-d=/project",
        "-p=rw",
        "-u=u-1,u-2",
        "-g=g-1",
      ]);

      await h.call("sco_afs_dir_acl_create", {
        volumeId: "vol-1",
        dirPath: "/project",
        permission: "r",
        users: ["all"],
        confirm: true,
      });
      assert.deepEqual(h.runner.lastRequest().argv, [
        "afs",
        "dir-acl",
        "create",
        "-i=vol-1",
        "-d=/project",
        "-p=r",
        "-u=all",
      ]);
    } finally {
      await h.close();
    }
  });

  it("requires a principal for ACL grants", async () => {
    const h = await createHarness({ env: {} });
    try {
      const result = await h.call("sco_afs_dir_acl_create", {
        volumeId: "vol-1",
        dirPath: "/project",
        permission: "r",
        confirm: true,
      });
      assert.equal(result.isError, true);
      assert.match(textOf(result), /at least one user or group/);
      assert.equal(h.runner.requests.length, 0);
    } finally {
      await h.close();
    }
  });

  it("blocks mutations in read-only mode", async () => {
    const h = await createHarness({ env: { SCO_READ_ONLY: "1" } });
    try {
      const result = await h.call("sco_afs_dir_quota_delete", {
        volumeId: "vol-1",
        dirPath: "/project",
        confirm: true,
      });
      assert.equal(result.isError, true);
      assert.match(textOf(result), /SCO_READ_ONLY/);
    } finally {
      await h.close();
    }
  });
});
