import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { isScoError } from "../src/cli/errors.js";
import {
  buildCciConfig,
  cciAppSpecSchema,
  renderCciConfig,
} from "../src/tools/cci-config.js";

const MINIMAL = {
  resourcePool: { name: "prod-cluster" },
  containers: [{ name: "main", image: "registry/app:1" }],
  resourceSpec: { name: "N2lS.Ie.I60.1" },
};

describe("cci app spec", () => {
  it("applies documented defaults", () => {
    const spec = cciAppSpecSchema.parse(MINIMAL);
    assert.equal(spec.replicas, 1);
    assert.equal(spec.priority, "NORMAL");
    assert.equal(spec.quotaType, "RESERVED");
  });

  it("maps a minimal spec onto CLI keys", () => {
    const config = buildCciConfig(cciAppSpecSchema.parse(MINIMAL));
    assert.deepEqual(config, {
      resource_pool: { name: "prod-cluster" },
      replicas: 1,
      template: {
        containers: [{ name: "main", image_path: "registry/app:1", volume_mounts: [] }],
        init_containers: [],
        resource_spec: { name: "N2lS.Ie.I60.1" },
      },
      scheduling: { priority: "NORMAL", quota_type: "RESERVED" },
    });
  });

  it("renders resource requests, mounts and scheduling", () => {
    const yaml = renderCciConfig(
      cciAppSpecSchema.parse({
        displayName: "awesome",
        resourcePool: {
          name: "prod-cluster",
          availableZone: "cn-sh-01a",
          vpcId: "vpc-1",
        },
        replicas: 2,
        containers: [
          {
            name: "main",
            image: "registry/app:2",
            cpu: 12,
            gpu: 1,
            memory: "120GiB",
            command: ["sleep", "inf"],
            mounts: [
              {
                id: "vol-1",
                mountPath: "/data",
                type: "PV_AFS",
                subdir: "/",
                zone: "cn-sh-01a",
                displayName: "shared",
              },
            ],
          },
        ],
        initContainers: [{ name: "init", image: "busybox:1" }],
        resourceSpec: { name: "N3lS.Ii.I60.2" },
        priority: "HIGH",
        quotaType: "SPOT",
        instanceAffinity: "POD_AFFINITY",
        terminationGracePeriodSeconds: 300,
      }),
    );

    assert.equal(
      yaml,
      [
        'display_name: "awesome"',
        "resource_pool:",
        '  name: "prod-cluster"',
        '  available_zone: "cn-sh-01a"',
        '  vpc_id: "vpc-1"',
        "replicas: 2",
        "template:",
        "  containers:",
        '    - name: "main"',
        '      image_path: "registry/app:2"',
        "      resource_request:",
        '        cpu: "12"',
        '        nvidia.com/gpu: "1"',
        '        memory: "120GiB"',
        "      command:",
        '        - "sleep"',
        '        - "inf"',
        "      volume_mounts:",
        '        - type: "PV_AFS"',
        '          id: "vol-1"',
        '          mount_path: "/data"',
        '          subdir: "/"',
        '          zone: "cn-sh-01a"',
        '          display_name: "shared"',
        "  init_containers:",
        '    - name: "init"',
        '      image_path: "busybox:1"',
        "      volume_mounts: []",
        "  resource_spec:",
        '    name: "N3lS.Ii.I60.2"',
        "scheduling:",
        '  priority: "HIGH"',
        '  quota_type: "SPOT"',
        '  instance_affinity: "POD_AFFINITY"',
        "termination_grace_period_seconds: 300",
        "",
      ].join("\n"),
    );
  });

  it("treats numeric cpu values as strings", () => {
    const yaml = renderCciConfig(
      cciAppSpecSchema.parse({
        ...MINIMAL,
        containers: [{ name: "main", image: "img", cpu: 4 }],
      }),
    );
    assert.match(yaml, /cpu: "4"/);
  });

  it("rejects relative mount paths", () => {
    const spec = cciAppSpecSchema.parse({
      ...MINIMAL,
      containers: [
        {
          name: "main",
          image: "img",
          mounts: [{ id: "vol-1", mountPath: "data" }],
        },
      ],
    });
    assert.throws(
      () => buildCciConfig(spec),
      (error: unknown) =>
        isScoError(error) && error.code === "SCO_INVALID_ARGS" && /absolute/.test(error.message),
    );
  });

  it("rejects specs without containers", () => {
    assert.throws(
      () => cciAppSpecSchema.parse({ ...MINIMAL, containers: [] }),
      /at least 1/,
    );
  });
});
