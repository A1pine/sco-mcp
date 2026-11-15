/**
 * AFS (shared filesystem) tools.
 *
 * Reference: `sco afs volume|dir-quota|dir-acl <verb>`.
 *
 * Quota and ACL changes are destructive and require confirm: true. Short flags
 * (`-i`, `-d`, `-p`, `-u`, `-g`) are used because they are documented aliases
 * and match the examples in the SCO docs exactly.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { buildCommand } from "../cli/args.js";
import { ScoError, toScoError } from "../cli/errors.js";
import { globalFlags } from "../config.js";
import type { ToolContext } from "./context.js";
import { failureResult, runScoTool } from "./result.js";
import { mutationShape } from "./sco-flags.js";

const volumeShape = {
  volumeId: z.string().min(1).describe("AFS volume id"),
};

const dirShape = {
  dirPath: z.string().min(1).describe("Absolute directory path inside the volume"),
};

const quotaShape = {
  ...volumeShape,
  ...dirShape,
  files: z.number().int().min(0).optional().describe("File-count quota"),
  capacity: z.number().int().min(0).optional().describe("Capacity quota in GiB"),
  ...mutationShape,
};

/** The CLI rejects quota rules that cap neither files nor capacity. */
function requireQuotaValues(files?: number, capacity?: number): void {
  if ((files ?? 0) <= 0 && (capacity ?? 0) <= 0) {
    throw new ScoError(
      "SCO_INVALID_ARGS",
      "provide files and/or capacity with a positive value; both are unset",
    );
  }
}

export function registerAfsTools(server: McpServer, context: ToolContext): void {
  const globals = globalFlags(context.config);

  server.registerTool(
    "sco_afs_volume_list",
    {
      title: "List AFS volumes",
      description:
        "List shared filesystem volumes, or describe one when volumeId is given (`sco afs volume list`).",
      inputSchema: {
        volumeId: z
          .string()
          .min(1)
          .optional()
          .describe("Limit the result to one volume"),
      },
    },
    async (args) => {
      try {
        return await runScoTool(context, {
          argv: buildCommand(["afs", "volume", "list"], {
            flags: { ...globals, "-i": args.volumeId },
          }),
        });
      } catch (error) {
        return failureResult(toScoError(error));
      }
    },
  );

  server.registerTool(
    "sco_afs_volume_ls",
    {
      title: "List an AFS volume's directories",
      description:
        "List directories in a volume, optionally rooted at dirPath (`sco afs volume ls`).",
      inputSchema: {
        ...volumeShape,
        dirPath: z.string().min(1).optional().describe("Directory to list"),
      },
    },
    async (args) => {
      try {
        return await runScoTool(context, {
          argv: buildCommand(["afs", "volume", "ls"], {
            flags: { ...globals, "-i": args.volumeId, "-d": args.dirPath },
          }),
        });
      } catch (error) {
        return failureResult(toScoError(error));
      }
    },
  );

  server.registerTool(
    "sco_afs_dir_quota_list",
    {
      title: "List AFS directory quotas",
      description:
        "List quota rules for a volume, optionally filtered by dirPath (`sco afs dir-quota list`).",
      inputSchema: {
        ...volumeShape,
        dirPath: z.string().min(1).optional().describe("Directory to inspect"),
      },
    },
    async (args) => {
      try {
        return await runScoTool(context, {
          argv: buildCommand(["afs", "dir-quota", "list"], {
            flags: { ...globals, "-i": args.volumeId, "-d": args.dirPath },
          }),
        });
      } catch (error) {
        return failureResult(toScoError(error));
      }
    },
  );

  for (const verb of ["create", "update"] as const) {
    server.registerTool(
      `sco_afs_dir_quota_${verb}`,
      {
        title: `${verb === "create" ? "Create" : "Update"} an AFS directory quota`,
        description: `${verb === "create" ? "Create" : "Update"} a directory quota rule (\`sco afs dir-quota ${verb}\`). Requires confirm: true.`,
        inputSchema: { ...quotaShape },
      },
      async (args) => {
        try {
          requireQuotaValues(args.files, args.capacity);
          const argv = buildCommand(["afs", "dir-quota", verb], {
            flags: {
              ...globals,
              "-i": args.volumeId,
              "-d": args.dirPath,
              "--files": args.files,
              "--capacity": args.capacity,
            },
          });
          return await runScoTool(context, {
            argv,
            destructive: true,
            confirm: args.confirm,
            dryRun: args.dryRun,
          });
        } catch (error) {
          return failureResult(toScoError(error));
        }
      },
    );
  }

  server.registerTool(
    "sco_afs_dir_quota_delete",
    {
      title: "Delete an AFS directory quota",
      description:
        "Remove a directory quota rule (`sco afs dir-quota delete`). Requires confirm: true.",
      inputSchema: {
        ...volumeShape,
        ...dirShape,
        ...mutationShape,
      },
    },
    async (args) => {
      try {
        const argv = buildCommand(["afs", "dir-quota", "delete"], {
          flags: { ...globals, "-i": args.volumeId, "-d": args.dirPath },
        });
        return await runScoTool(context, {
          argv,
          destructive: true,
          confirm: args.confirm,
          dryRun: args.dryRun,
        });
      } catch (error) {
        return failureResult(toScoError(error));
      }
    },
  );

  server.registerTool(
    "sco_afs_dir_acl_list",
    {
      title: "List AFS directory ACLs",
      description:
        "List ACL rules for a volume, optionally filtered by dirPath (`sco afs dir-acl list`).",
      inputSchema: {
        ...volumeShape,
        dirPath: z.string().min(1).optional().describe("Directory to inspect"),
      },
    },
    async (args) => {
      try {
        return await runScoTool(context, {
          argv: buildCommand(["afs", "dir-acl", "list"], {
            flags: { ...globals, "-i": args.volumeId, "-d": args.dirPath },
          }),
        });
      } catch (error) {
        return failureResult(toScoError(error));
      }
    },
  );

  server.registerTool(
    "sco_afs_dir_acl_create",
    {
      title: "Create an AFS directory ACL",
      description:
        "Grant read or read-write access on a directory to users and/or groups (`sco afs dir-acl create`). Requires confirm: true.",
      inputSchema: {
        ...volumeShape,
        ...dirShape,
        permission: z.enum(["r", "rw"]).describe("r = read-only, rw = read-write"),
        users: z
          .array(z.string().min(1))
          .optional()
          .describe('User ids, or ["all"] for every user in the tenant'),
        groups: z.array(z.string().min(1)).optional().describe("Group ids"),
        ...mutationShape,
      },
    },
    async (args) => {
      try {
        if ((args.users?.length ?? 0) === 0 && (args.groups?.length ?? 0) === 0) {
          throw new ScoError(
            "SCO_INVALID_ARGS",
            "provide at least one user or group",
          );
        }
        const argv = buildCommand(["afs", "dir-acl", "create"], {
          flags: {
            ...globals,
            "-i": args.volumeId,
            "-d": args.dirPath,
            "-p": args.permission,
            "-u": args.users,
            "-g": args.groups,
          },
        });
        return await runScoTool(context, {
          argv,
          destructive: true,
          confirm: args.confirm,
          dryRun: args.dryRun,
        });
      } catch (error) {
        return failureResult(toScoError(error));
      }
    },
  );
}
