/**
 * AEC2 (elastic compute cluster) tools.
 *
 * Reference: `sco aec2 clusters <verb>`.
 *
 * These are intentionally read-only: creating or deleting clusters, and
 * attaching nodes, are operational actions that belong in the console rather
 * than an LLM-driven session. The worker-spec listing exists because
 * sco_acp_job_create needs a valid workerSpec string.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { buildCommand } from "../cli/args.js";
import { toScoError } from "../cli/errors.js";
import { globalFlags, resolveAec2, resolveWorkspace } from "../config.js";
import type { ToolContext } from "./context.js";
import { failureResult, runScoTool } from "./result.js";
import { workspaceShape } from "./sco-flags.js";

export function registerAec2Tools(server: McpServer, context: ToolContext): void {
  const globals = globalFlags(context.config);

  server.registerTool(
    "sco_aec2_cluster_list",
    {
      title: "List AEC2 clusters",
      description:
        "List elastic compute clusters visible to the account (`sco aec2 clusters list`).",
      inputSchema: {},
    },
    async () => {
      try {
        return await runScoTool(context, {
          argv: buildCommand(["aec2", "clusters", "list"], { flags: globals }),
        });
      } catch (error) {
        return failureResult(toScoError(error));
      }
    },
  );

  server.registerTool(
    "sco_aec2_cluster_describe",
    {
      title: "Describe an AEC2 cluster",
      description:
        "Fetch one elastic compute cluster (`sco aec2 clusters describe`). Defaults to SCO_AEC2.",
      inputSchema: {
        aec2Name: z
          .string()
          .min(1)
          .optional()
          .describe("Cluster name; defaults to SCO_AEC2"),
      },
    },
    async (args) => {
      try {
        const argv = buildCommand(["aec2", "clusters", "describe"], {
          flags: {
            ...globals,
            name: resolveAec2(context.config, args.aec2Name),
          },
        });
        return await runScoTool(context, { argv });
      } catch (error) {
        return failureResult(toScoError(error));
      }
    },
  );

  server.registerTool(
    "sco_aec2_workerspec_list",
    {
      title: "List AEC2 worker specs",
      description:
        "List the worker specifications a cluster offers (`sco aec2 clusters list-workerspec`). Use the returned names as workerSpec in sco_acp_job_create.",
      inputSchema: {
        ...workspaceShape,
        aec2Name: z
          .string()
          .min(1)
          .optional()
          .describe("Cluster name; defaults to SCO_AEC2"),
      },
    },
    async (args) => {
      try {
        const argv = buildCommand(["aec2", "clusters", "list-workerspec"], {
          flags: {
            ...globals,
            "workspace-name": resolveWorkspace(context.config, args.workspace),
            "aec2-name": resolveAec2(context.config, args.aec2Name),
          },
        });
        return await runScoTool(context, { argv });
      } catch (error) {
        return failureResult(toScoError(error));
      }
    },
  );
}
