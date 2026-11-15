/**
 * Configuration is read once from the environment at startup and threaded
 * through every tool invocation. Explicit tool arguments always take
 * precedence over these defaults.
 */

import { ScoError } from "./cli/errors.js";

export interface ScoMcpConfig {
  /** `sco` executable name or path (SCO_BIN). */
  bin: string;
  /** Default workspace for ACP/CCI calls (SCO_WORKSPACE). */
  workspace?: string;
  /** Default AEC2 cluster (SCO_AEC2). */
  aec2?: string;
  /** CLI profile (SCO_PROFILE). */
  profile?: string;
  /** Subscription override for ECP-style commands (SCO_SUBSCRIPTION). */
  subscription?: string;
  /** Resource group override (SCO_RESOURCE_GROUP). */
  resourceGroup?: string;
  /** Per-invocation timeout (SCO_TIMEOUT_MS). */
  timeoutMs: number;
  /** Byte cap per output stream (SCO_MAX_OUTPUT_BYTES). */
  maxOutputBytes: number;
  /** Reject mutating tools entirely (SCO_READ_ONLY). */
  readOnly: boolean;
  /** Enable the `sco_raw` escape hatch (SCO_ALLOW_RAW). */
  allowRaw: boolean;
}

export const DEFAULT_TIMEOUT_MS = 120_000;
export const DEFAULT_MAX_OUTPUT_BYTES = 1_048_576;

const TRUE_VALUES = new Set(["1", "true", "yes", "on"]);
const FALSE_VALUES = new Set(["0", "false", "no", "off", ""]);

export function parseBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  const normalized = value.trim().toLowerCase();
  if (TRUE_VALUES.has(normalized)) return true;
  if (FALSE_VALUES.has(normalized)) return false;
  throw new ScoError(
    "SCO_INVALID_ARGS",
    `invalid boolean value "${value}" (expected true/false, 1/0, yes/no, on/off)`,
  );
}

export function parsePositiveInt(
  value: string | undefined,
  fallback: number,
  name: string,
): number {
  if (value === undefined || value.trim() === "") return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new ScoError(
      "SCO_INVALID_ARGS",
      `${name} must be a positive integer, received "${value}"`,
    );
  }
  return parsed;
}

function trimmed(value: string | undefined): string | undefined {
  const result = value?.trim();
  return result ? result : undefined;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ScoMcpConfig {
  return {
    bin: trimmed(env.SCO_BIN) ?? "sco",
    workspace: trimmed(env.SCO_WORKSPACE),
    aec2: trimmed(env.SCO_AEC2),
    profile: trimmed(env.SCO_PROFILE),
    subscription: trimmed(env.SCO_SUBSCRIPTION),
    resourceGroup: trimmed(env.SCO_RESOURCE_GROUP),
    timeoutMs: parsePositiveInt(env.SCO_TIMEOUT_MS, DEFAULT_TIMEOUT_MS, "SCO_TIMEOUT_MS"),
    maxOutputBytes: parsePositiveInt(
      env.SCO_MAX_OUTPUT_BYTES,
      DEFAULT_MAX_OUTPUT_BYTES,
      "SCO_MAX_OUTPUT_BYTES",
    ),
    readOnly: parseBoolean(env.SCO_READ_ONLY, false),
    allowRaw: parseBoolean(env.SCO_ALLOW_RAW, false),
  };
}

/** Global flags accepted by every SCO subcommand. */
export function globalFlags(
  config: ScoMcpConfig,
  overrides: { profile?: string } = {},
): Record<string, string | undefined> {
  return {
    profile: overrides.profile ?? config.profile,
    subscription: config.subscription,
    "resource-group": config.resourceGroup,
  };
}

/** Resolve a workspace from an explicit argument or the environment default. */
export function resolveWorkspace(
  config: ScoMcpConfig,
  explicit?: string,
): string {
  const workspace = trimmed(explicit) ?? config.workspace;
  if (!workspace) {
    throw new ScoError(
      "SCO_INVALID_ARGS",
      "workspace is required: pass workspace or set SCO_WORKSPACE",
    );
  }
  return workspace;
}

/** Resolve an AEC2 cluster from an explicit argument or the environment default. */
export function resolveAec2(config: ScoMcpConfig, explicit?: string): string {
  const aec2 = trimmed(explicit) ?? config.aec2;
  if (!aec2) {
    throw new ScoError(
      "SCO_INVALID_ARGS",
      "aec2Name is required: pass aec2Name or set SCO_AEC2",
    );
  }
  return aec2;
}
