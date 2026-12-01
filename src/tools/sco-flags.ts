/**
 * SCO-specific flag encodings and shared schema fragments.
 *
 * These functions are pure so their exact output can be unit-tested without a
 * CLI: the SCO CLI has strict string formats that are easy to get subtly wrong.
 */

import { z } from "zod";

import { ScoError } from "../cli/errors.js";

/** `volumeId[/subdir]:mountPath` — `sco acp jobs create --storage-mount` */
export interface StorageMount {
  volumeId: string;
  /** Subdirectory inside the volume; a leading `/` is stripped. */
  subdir?: string;
  /** Absolute path inside the container, usually `/data`. */
  path: string;
}

export function renderStorageMount(mount: StorageMount): string {
  const { volumeId, subdir, path } = mount;
  for (const [name, value] of Object.entries({ volumeId, path })) {
    if (!value || /[:,]/.test(value)) {
      throw new ScoError(
        "SCO_INVALID_ARGS",
        `invalid storage mount ${name}: "${value}" (must be non-empty and contain no ':' or ',')`,
      );
    }
  }
  if (!path.startsWith("/")) {
    throw new ScoError(
      "SCO_INVALID_ARGS",
      `storage mount path must be absolute, received "${path}"`,
    );
  }
  if (subdir !== undefined && /[:,]/.test(subdir)) {
    throw new ScoError(
      "SCO_INVALID_ARGS",
      `invalid storage mount subdir "${subdir}" (must not contain ':' or ',')`,
    );
  }
  const normalizedSubdir = subdir?.replace(/^\/+/, "");
  if (subdir !== undefined && normalizedSubdir === "") {
    throw new ScoError(
      "SCO_INVALID_ARGS",
      `invalid storage mount subdir "${subdir}" (must name a directory inside the volume)`,
    );
  }
  return normalizedSubdir ? `${volumeId}/${normalizedSubdir}:${path}` : `${volumeId}:${path}`;
}

/** `key1=value1,key2=value2` — `sco acp jobs create --env` */
export function renderEnvPairs(env: Record<string, string> | undefined): string | undefined {
  if (!env) return undefined;
  const entries = Object.entries(env);
  if (entries.length === 0) return undefined;

  return entries
    .map(([key, value]) => {
      if (!key || /[:,]/.test(key)) {
        throw new ScoError(
          "SCO_INVALID_ARGS",
          `invalid env var name "${key}" (must not contain ':' or ',')`,
        );
      }
      if (/[,]/.test(value)) {
        throw new ScoError(
          "SCO_INVALID_ARGS",
          `invalid value for env var "${key}": commas would break the CLI list format`,
        );
      }
      return `${key}=${value}`;
    })
    .join(",");
}

/** Confirmation + dry-run controls shared by mutating tools. */
export const mutationShape = {
  confirm: z
    .boolean()
    .optional()
    .describe(
      "Must be true to actually execute a mutating command. When omitted or false the tool refuses and shows the command it would have run.",
    ),
  dryRun: z
    .boolean()
    .optional()
    .describe("Return the exact command line without executing it."),
} as const;

export const workspaceShape = {
  workspace: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Workspace name. Defaults to the SCO_WORKSPACE environment variable when omitted.",
    ),
} as const;

export const jobIdShape = {
  jobId: z
    .string()
    .min(1)
    .describe(
      "ACP job id (trailing segment of `id` from sco_acp_job_list, e.g. om-59u5pwy4) or job name. The display_name is not accepted by the CLI.",
    ),
} as const;
