/**
 * CCI (Cloud Container Instance) app tools.
 *
 * Reference: `sco cci apps <verb>`.
 *
 * `create` needs a YAML config file, so callers may either point at an existing
 * file (`configPath`) or pass a structured `spec` that this module renders to a
 * throwaway temp file for the duration of the call.
 */

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { buildCommand } from "../cli/args.js";
import { ScoError, toScoError } from "../cli/errors.js";
import { globalFlags, resolveWorkspace } from "../config.js";
import { cciAppSpecShape, renderCciConfig } from "./cci-config.js";
import type { ToolContext } from "./context.js";
import { failureResult, runScoTool } from "./result.js";
import { mutationShape, workspaceShape } from "./sco-flags.js";

const appNameShape = {
  appName: z.string().min(1).describe("CCI app name"),
};

const UPDATE_TARGETS = ["replicas", "displayName", "ports"] as const;

async function withRenderedConfig<T>(
  yaml: string,
  fn: (configPath: string) => Promise<T>,
): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "sco-mcp-cci-"));
  try {
    const configPath = join(dir, "app.yaml");
    await writeFile(configPath, yaml, "utf8");
    return await fn(configPath);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function registerCciTools(server: McpServer, context: ToolContext): void {
  const globals = globalFlags(context.config);

  server.registerTool(
    "sco_cci_app_create",
    {
      title: "Create CCI app",
      description:
        "Create a Cloud Container Instance app (`sco cci apps create`). Pass either configPath (existing YAML) or spec (rendered to a temporary YAML file). Requires confirm: true.",
      inputSchema: {
        ...workspaceShape,
        appName: z
          .string()
          .min(1)
          .optional()
          .describe("App name; the CLI generates one when omitted"),
        configPath: z
          .string()
          .min(1)
          .optional()
          .describe("Path to an existing YAML config file"),
        spec: z
          .object(cciAppSpecShape)
          .optional()
          .describe("Structured app spec, rendered to YAML for --config"),
        ports: z
          .array(z.number().int().min(1).max(65535))
          .optional()
          .describe("Service ports exposed by the app"),
        ...mutationShape,
      },
    },
    async (args) => {
      try {
        if ((args.configPath === undefined) === (args.spec === undefined)) {
          throw new ScoError(
            "SCO_INVALID_ARGS",
            "provide exactly one of configPath or spec",
          );
        }

        const flags = {
          ...globals,
          "workspace-name": resolveWorkspace(context.config, args.workspace),
          config: args.configPath,
          ports: args.ports,
        };

        const yaml = args.spec === undefined ? undefined : renderCciConfig(args.spec);

        const execute = (configPath?: string) =>
          runScoTool(context, {
            argv: buildCommand(
              ["cci", "apps", "create"],
              {
                flags: { ...flags, config: configPath ?? flags.config },
                positional: args.appName ? [args.appName] : [],
              },
            ),
            destructive: true,
            confirm: args.confirm,
            dryRun: args.dryRun,
            summary:
              args.dryRun && yaml !== undefined
                ? `generated config (temporary file removed after this call):\n\n${yaml}`
                : undefined,
          });

        if (yaml === undefined) return await execute();

        return await withRenderedConfig(yaml, (configPath) =>
          execute(configPath),
        );
      } catch (error) {
        return failureResult(toScoError(error));
      }
    },
  );

  server.registerTool(
    "sco_cci_app_list",
    {
      title: "List CCI apps",
      description:
        "List Cloud Container Instances in a workspace (`sco cci apps list`), returning JSON. Filters are applied by the CLI.",
      inputSchema: {
        ...workspaceShape,
        keyword: z
          .string()
          .optional()
          .describe("Fuzzy match on user_name, display_name or name"),
        aec2Name: z.string().optional().describe("Filter by AEC2 cluster"),
        state: z.string().optional().describe("Filter by app state, e.g. RUNNING"),
        pageToken: z.number().int().min(1).optional(),
        pageSize: z.number().int().min(1).max(500).optional(),
      },
    },
    async (args) => {
      try {
        const argv = buildCommand(["cci", "apps", "list"], {
          flags: {
            ...globals,
            "workspace-name": resolveWorkspace(context.config, args.workspace),
            keyword: args.keyword,
            "aec2-name": args.aec2Name,
            state: args.state,
            "page-token": args.pageToken,
            "page-size": args.pageSize,
            "-o": "json",
          },
        });
        return await runScoTool(context, { argv });
      } catch (error) {
        return failureResult(toScoError(error));
      }
    },
  );

  server.registerTool(
    "sco_cci_app_describe",
    {
      title: "Describe a CCI app",
      description: "Fetch one Cloud Container Instance (`sco cci apps describe`).",
      inputSchema: {
        ...workspaceShape,
        ...appNameShape,
        format: z
          .enum(["json", "yaml"])
          .default("json")
          .describe("CLI output format"),
      },
    },
    async (args) => {
      try {
        const argv = buildCommand(["cci", "apps", "describe"], {
          flags: {
            ...globals,
            "workspace-name": resolveWorkspace(context.config, args.workspace),
            "--format": args.format,
          },
          positional: [args.appName],
        });
        return await runScoTool(context, {
          argv,
          parseJson: args.format === "json",
        });
      } catch (error) {
        return failureResult(toScoError(error));
      }
    },
  );

  server.registerTool(
    "sco_cci_app_update",
    {
      title: "Update a CCI app",
      description:
        "Change one property of a CCI app (`sco cci apps update`). The CLI accepts exactly one of replicas, displayName or ports per call. Requires confirm: true.",
      inputSchema: {
        ...workspaceShape,
        ...appNameShape,
        replicas: z.number().int().min(1).max(128).optional(),
        displayName: z.string().min(1).optional(),
        ports: z.array(z.number().int().min(1).max(65535)).optional(),
        ...mutationShape,
      },
    },
    async (args) => {
      try {
        const provided = UPDATE_TARGETS.filter(
          (key) => args[key] !== undefined,
        );
        if (provided.length !== 1) {
          throw new ScoError(
            "SCO_INVALID_ARGS",
            `provide exactly one of ${UPDATE_TARGETS.join(", ")}; the SCO CLI updates one property per call`,
          );
        }

        const argv = buildCommand(["cci", "apps", "update"], {
          flags: {
            ...globals,
            "workspace-name": resolveWorkspace(context.config, args.workspace),
            replicas: args.replicas,
            "display-name": args.displayName,
            ports: args.ports,
          },
          positional: [args.appName],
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

  for (const verb of ["start", "stop"] as const) {
    server.registerTool(
      `sco_cci_app_${verb}`,
      {
        title: `${verb === "start" ? "Start" : "Stop"} a CCI app`,
        description: `${verb === "start" ? "Start" : "Stop"} a Cloud Container Instance (\`sco cci apps ${verb}\`). Requires confirm: true.`,
        inputSchema: {
          ...workspaceShape,
          ...appNameShape,
          ...mutationShape,
        },
      },
      async (args) => {
        try {
          const argv = buildCommand(["cci", "apps", verb], {
            flags: {
              ...globals,
              "workspace-name": resolveWorkspace(context.config, args.workspace),
            },
            positional: [args.appName],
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
    "sco_cci_app_delete",
    {
      title: "Delete CCI apps",
      description:
        "Delete one or more Cloud Container Instances (`sco cci apps delete`). Requires confirm: true.",
      inputSchema: {
        ...workspaceShape,
        appNames: z.array(z.string().min(1)).min(1),
        ...mutationShape,
      },
    },
    async (args) => {
      try {
        const argv = buildCommand(["cci", "apps", "delete"], {
          flags: {
            ...globals,
            "workspace-name": resolveWorkspace(context.config, args.workspace),
          },
          positional: args.appNames,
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
