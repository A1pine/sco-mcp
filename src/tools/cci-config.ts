/**
 * Builds the YAML document that `sco cci apps create --config` expects.
 *
 * The CLI requires a config file rather than flags, so the MCP surface accepts
 * a structured spec and renders it here. Keeping the mapping in one pure
 * function makes it directly testable against the documented schema.
 *
 * Reference: `sco cci apps create` (SCO_Refrence__CCI__instances__create.md).
 */

import { z } from "zod";

import { ScoError } from "../cli/errors.js";
import { toYaml, type YamlValue } from "../cli/yaml.js";

export const CCI_MOUNT_TYPES = ["PV_AFS", "CONFIGMAP", "SECRET"] as const;
export const CCI_PRIORITIES = ["NORMAL", "HIGH", "HIGHEST"] as const;
export const CCI_QUOTA_TYPES = ["RESERVED", "SPOT"] as const;
export const CCI_AFFINITIES = [
  "POD_AFFINITY_TYPE_UNSPECIFIED",
  "POD_AFFINITY",
  "POD_ANITAFFINITY",
] as const;

const mountShape = {
  id: z.string().min(1).describe("Volume id (AFS volume, ConfigMap or Secret)"),
  mountPath: z.string().min(1).describe("Absolute mount path inside the container"),
  type: z
    .enum(CCI_MOUNT_TYPES)
    .optional()
    .describe("Volume kind; the CLI defaults to PV_AFS"),
  subdir: z.string().optional().describe("Subdirectory inside the volume"),
  zone: z.string().optional().describe("Availability zone of the volume"),
  displayName: z.string().optional().describe("Human-readable volume name"),
};

const containerShape = {
  name: z.string().min(1),
  image: z.string().min(1).describe("Container image path"),
  cpu: z
    .union([z.string(), z.number()])
    .optional()
    .describe("CPU request, in cores (e.g. 12)"),
  gpu: z.number().int().min(0).optional().describe("GPU count (nvidia.com/gpu)"),
  memory: z.string().optional().describe("Memory request with unit, e.g. 120GiB"),
  command: z.array(z.string()).optional().describe("Entrypoint argv"),
  mounts: z.array(z.object(mountShape)).optional(),
};

export const cciAppSpecShape = {
  displayName: z.string().min(1).optional(),
  resourcePool: z.object({
    name: z.string().min(1),
    availableZone: z.string().optional(),
    vpcId: z.string().optional(),
  }),
  replicas: z.number().int().min(1).max(128).default(1),
  containers: z.array(z.object(containerShape)).min(1),
  initContainers: z.array(z.object(containerShape)).optional(),
  resourceSpec: z.object({ name: z.string().min(1) }),
  priority: z.enum(CCI_PRIORITIES).default("NORMAL"),
  quotaType: z.enum(CCI_QUOTA_TYPES).default("RESERVED"),
  instanceAffinity: z.enum(CCI_AFFINITIES).optional(),
  terminationGracePeriodSeconds: z.number().int().min(0).optional(),
} as const;

export const cciAppSpecSchema = z.object(cciAppSpecShape);

export type CciAppSpec = z.infer<typeof cciAppSpecSchema>;
type CciContainer = CciAppSpec["containers"][number];

function renderContainer(container: CciContainer): { [key: string]: YamlValue } {
  const resourceRequest: { [key: string]: YamlValue } = {};
  if (container.cpu !== undefined) resourceRequest.cpu = String(container.cpu);
  if (container.gpu !== undefined) {
    resourceRequest["nvidia.com/gpu"] = String(container.gpu);
  }
  if (container.memory !== undefined) resourceRequest.memory = container.memory;

  const mounts = (container.mounts ?? []).map((mount) => {
    if (!mount.mountPath.startsWith("/")) {
      throw new ScoError(
        "SCO_INVALID_ARGS",
        `container "${container.name}": mount path must be absolute, received "${mount.mountPath}"`,
      );
    }
    const rendered: { [key: string]: YamlValue } = {};
    if (mount.type !== undefined) rendered.type = mount.type;
    rendered.id = mount.id;
    rendered.mount_path = mount.mountPath;
    if (mount.subdir !== undefined) rendered.subdir = mount.subdir;
    if (mount.zone !== undefined) rendered.zone = mount.zone;
    if (mount.displayName !== undefined) rendered.display_name = mount.displayName;
    return rendered;
  });

  const rendered: { [key: string]: YamlValue } = {
    name: container.name,
    image_path: container.image,
  };
  if (Object.keys(resourceRequest).length > 0) {
    rendered.resource_request = resourceRequest;
  }
  if (container.command !== undefined) rendered.command = container.command;
  rendered.volume_mounts = mounts;
  return rendered;
}

/** Map a structured spec onto the exact snake_case keys the CLI expects. */
export function buildCciConfig(spec: CciAppSpec): { [key: string]: YamlValue } {
  const resourcePool: { [key: string]: YamlValue } = { name: spec.resourcePool.name };
  if (spec.resourcePool.availableZone !== undefined) {
    resourcePool.available_zone = spec.resourcePool.availableZone;
  }
  if (spec.resourcePool.vpcId !== undefined) {
    resourcePool.vpc_id = spec.resourcePool.vpcId;
  }

  const template: { [key: string]: YamlValue } = {
    containers: spec.containers.map(renderContainer),
    init_containers: (spec.initContainers ?? []).map(renderContainer),
    resource_spec: { name: spec.resourceSpec.name },
  };

  const scheduling: { [key: string]: YamlValue } = {
    priority: spec.priority,
    quota_type: spec.quotaType,
  };
  if (spec.instanceAffinity !== undefined) {
    scheduling.instance_affinity = spec.instanceAffinity;
  }

  const document: { [key: string]: YamlValue } = {};
  if (spec.displayName !== undefined) document.display_name = spec.displayName;
  document.resource_pool = resourcePool;
  document.replicas = spec.replicas;
  document.template = template;
  document.scheduling = scheduling;
  if (spec.terminationGracePeriodSeconds !== undefined) {
    document.termination_grace_period_seconds = spec.terminationGracePeriodSeconds;
  }
  return document;
}

/** Render the spec as YAML ready to be written to a `--config` file. */
export function renderCciConfig(spec: CciAppSpec): string {
  return toYaml(buildCciConfig(spec));
}
