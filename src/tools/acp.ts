/**
 * ACP (AI Computing Platform) training/batch job tools.
 *
 * Reference: `sco acp jobs <verb>`.
 * Interactive `exec` is intentionally not exposed: it opens a TTY shell and
 * cannot be driven over MCP.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { buildCommand } from "../cli/args.js";
import { ScoError } from "../cli/errors.js";
import { globalFlags, resolveAec2, resolveWorkspace } from "../config.js";
import type { ToolContext } from "./context.js";
import { guardTool, runScoTool } from "./result.js";
import {
  jobIdShape,
  mutationShape,
  renderEnvPairs,
  renderStorageMount,
  workspaceShape,
} from "./sco-flags.js";

const FRAMEWORKS = ["pytorch", "tensorflow", "senseparrots", "mpi"] as const;
const PRIORITIES = ["NORMAL", "HIGH", "HIGHEST"] as const;
const QUOTA_TYPES = ["reserved", "spot"] as const;
const JOB_STATES = [
  "STATE_UNSPECIFIED",
  "WAITING",
  "INIT",
  "QUEUEING",
  "CREATING",
  "STARTING",
  "RUNNING",
  "RESTARTING",
  "SUSPENDING",
  "SUSPENDED",
  "SUCCEEDED",
  "FAILED",
  "DELETING",
  "DELETED",
  "RECOVERING",
] as const;

export function registerAcpTools(server: McpServer, context: ToolContext): void {
  const globals = globalFlags(context.config);

  server.registerTool(
    "sco_acp_job_create",
    {
      title: "Create ACP training job",
      description:
        "Submit a training/batch job to an AEC2 cluster (`sco acp jobs create`). Requires confirm: true. Use sco_aec2_workerspec_list to discover valid workerSpec values.",
      inputSchema: {
        ...workspaceShape,
        aec2Name: z
          .string()
          .min(1)
          .optional()
          .describe("AEC2 cluster name; defaults to SCO_AEC2"),
        jobName: z.string().min(1).describe("Display name for the job"),
        image: z
          .string()
          .min(1)
          .describe("Container image URL, e.g. registry/ns/image:tag"),
        trainingFramework: z.enum(FRAMEWORKS).describe("Training framework"),
        workerNodes: z
          .number()
          .int()
          .min(1)
          .describe("Number of worker nodes"),
        workerSpec: z
          .string()
          .min(1)
          .describe("Worker spec name; comma-separate multiple specs"),
        command: z
          .string()
          .min(1)
          .describe("Shell command to run inside the container; join lines with ';'"),
        priority: z.enum(PRIORITIES).optional().describe("Scheduling priority (default NORMAL)"),
        quotaType: z
          .enum(QUOTA_TYPES)
          .optional()
          .describe("reserved (default) or spot for preemptible capacity"),
        storageMounts: z
          .array(
            z.object({
              volumeId: z.string().min(1),
              subdir: z.string().optional(),
              path: z.string().min(1).describe("Absolute mount path in the container"),
            }),
          )
          .optional()
          .describe("AFS volume mounts"),
        env: z
          .record(z.string())
          .optional()
          .describe("Environment variables as a key/value object"),
        enableFaultTolerance: z.boolean().optional(),
        enableAnomalyDetection: z
          .boolean()
          .optional()
          .describe("Requires enableFaultTolerance"),
        retryTimes: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("Number of retries. Positive counts require enableFaultTolerance."),
        az: z.string().optional().describe("Availability zone (required for public clusters)"),
        vpcId: z.string().optional().describe("VPC id (required for public clusters)"),
        ...mutationShape,
      },
      annotations: { destructiveHint: true, idempotentHint: false },
    },
    guardTool(async (args) => {
      // Explicitly disabling retries works even with fault tolerance disabled.
      if (args.enableFaultTolerance !== true) {
        for (const [flag, value] of [
          ["enableAnomalyDetection", args.enableAnomalyDetection],
          ["retryTimes", args.retryTimes === 0 ? undefined : args.retryTimes],
        ] as const) {
          if (value !== undefined) {
            throw new ScoError(
              "SCO_INVALID_ARGS",
              `${flag} requires enableFaultTolerance: true`,
            );
          }
        }
      }

      const mounts = (args.storageMounts ?? []).map(renderStorageMount);
      const argv = buildCommand(["acp", "jobs", "create"], {
        flags: {
          ...globals,
          workspaceName: resolveWorkspace(context.config, args.workspace),
          aec2Name: resolveAec2(context.config, args.aec2Name),
          jobName: args.jobName,
          containerImageUrl: args.image,
          trainingFramework: args.trainingFramework,
          workerNodes: args.workerNodes,
          workerSpec: args.workerSpec,
          command: args.command,
          priority: args.priority,
          quotaType: args.quotaType,
          storageMount: mounts.length > 0 ? mounts : undefined,
          env: renderEnvPairs(args.env),
          enableFaultTolerance: args.enableFaultTolerance,
          enableAnomalyDetection: args.enableAnomalyDetection,
          retryTimes: args.retryTimes,
          az: args.az,
          vpcId: args.vpcId,
        },
      });

      return runScoTool(context, {
        argv,
        destructive: true,
        confirm: args.confirm,
        dryRun: args.dryRun,
      });
    }),
  );

  server.registerTool(
    "sco_acp_job_list",
    {
      title: "List ACP jobs",
      description:
        "List jobs in a workspace with optional state/user/time filters (`sco acp jobs list -o json`). Each entry carries a full resource `id` (use its trailing segment, e.g. om-59u5pwy4) and a `display_name`; the CLI resolves job ids and job names, not display names.",
      inputSchema: {
        ...workspaceShape,
        pageSize: z.number().int().min(1).max(500).optional().describe("Jobs per page (default 10)"),
        pageToken: z.number().int().min(1).optional().describe("Page number, starting at 1"),
        state: z.enum(JOB_STATES).optional(),
        userName: z.string().optional().describe("Submitter name prefix"),
        createdAfter: z
          .string()
          .optional()
          .describe("RFC3339 or YYYY-MM-DDTHH:MM:SS lower bound"),
        createdBefore: z
          .string()
          .optional()
          .describe("Upper bound; only effective together with createdAfter"),
      },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    guardTool(async (args) => {
      const argv = buildCommand(["acp", "jobs", "list"], {
        flags: {
          ...globals,
          workspaceName: resolveWorkspace(context.config, args.workspace),
          pageSize: args.pageSize,
          pageToken: args.pageToken,
          state: args.state,
          userName: args.userName,
          createdAfter: args.createdAfter,
          createdBefore: args.createdBefore,
          "-o": "json",
        },
      });
      return runScoTool(context, { argv });
    }),
  );

  server.registerTool(
    "sco_acp_job_describe",
    {
      title: "Describe an ACP job",
      description:
        "Show full details for one job, including status, workers and events (`sco acp jobs describe`).",
      inputSchema: {
        ...workspaceShape,
        ...jobIdShape,
        format: z.enum(["json", "yaml", "xml"]).optional().describe("Output format (default json)"),
      },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    guardTool(async (args) => {
      const argv = buildCommand(["acp", "jobs", "describe"], {
        flags: {
          ...globals,
          workspaceName: resolveWorkspace(context.config, args.workspace),
          format: args.format ?? "json",
        },
        positional: [args.jobId],
      });
      return runScoTool(context, { argv });
    }),
  );

  server.registerTool(
    "sco_acp_job_workers",
    {
      title: "List ACP job workers",
      description:
        "List the pods/workers of a job with their status (`sco acp jobs get-workers`). Call this before requesting worker-specific logs.",
      inputSchema: { ...workspaceShape, ...jobIdShape },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    guardTool(async (args) => {
      const argv = buildCommand(["acp", "jobs", "get-workers"], {
        flags: {
          ...globals,
          workspaceName: resolveWorkspace(context.config, args.workspace),
        },
        positional: [args.jobId],
      });
      return runScoTool(context, { argv });
    }),
  );

  server.registerTool(
    "sco_acp_job_logs",
    {
      title: "Fetch ACP job logs",
      description:
        "Return a snapshot of a job's logs (`sco acp jobs stream-logs`). Streaming mode is never used because a tool call must terminate; rerun to poll.",
      inputSchema: {
        ...workspaceShape,
        ...jobIdShape,
        workerName: z
          .string()
          .optional()
          .describe("Worker/pod name such as master-0; defaults to the first pod"),
        containerName: z
          .string()
          .optional()
          .describe("Container inside the worker; defaults to the primary container"),
      },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    guardTool(async (args) => {
      const workspace = resolveWorkspace(context.config, args.workspace);
      const fetchLogs = (containerFlag: "--container-name" | "--container_name") =>
        runScoTool(context, {
          argv: buildCommand(["acp", "jobs", "stream-logs"], {
            flags: {
              ...globals,
              workspaceName: workspace,
              workerName: args.workerName,
              [containerFlag]: args.containerName,
            },
            positional: [args.jobId],
          }),
          parseJson: false,
        });
      const result = await fetchLogs("--container-name");
      const { exitCode, stderr } = result.structuredContent ?? {};
      // Some releases expose the underscore spelling. Only retry a parser
      // rejection of this flag, since other failures may be remote errors.
      if (
        args.containerName !== undefined &&
        typeof exitCode === "number" &&
        exitCode > 0 &&
        typeof stderr === "string" &&
        /^(?:Error:[ \t]*)?unknown flag:[ \t]*--container-name(?:=[^\r\n]*)?[ \t\r]*$/im.test(stderr)
      ) {
        return fetchLogs("--container_name");
      }
      return result;
    }),
  );

  server.registerTool(
    "sco_acp_job_copy",
    {
      title: "Copy an ACP job",
      description:
        "Create a new job from an existing job's configuration (`sco acp jobs copy`). Requires confirm: true.",
      inputSchema: {
        ...workspaceShape,
        jobName: z.string().min(1).describe("Name for the new job"),
        copyJobName: z
          .string()
          .min(1)
          .describe("Existing job name or id to copy from"),
        ...mutationShape,
      },
      annotations: { destructiveHint: true, idempotentHint: false },
    },
    guardTool(async (args) => {
      const argv = buildCommand(["acp", "jobs", "copy"], {
        flags: {
          ...globals,
          workspaceName: resolveWorkspace(context.config, args.workspace),
          jobName: args.jobName,
          copyJobName: args.copyJobName,
        },
      });
      return runScoTool(context, {
        argv,
        destructive: true,
        confirm: args.confirm,
        dryRun: args.dryRun,
      });
    }),
  );

  for (const [name, verb, description] of [
    ["sco_acp_job_stop", "stop", "Stop a running job (`sco acp jobs stop`)"],
    ["sco_acp_job_start", "start", "Start or restart a stopped job (`sco acp jobs start`)"],
    ["sco_acp_job_delete", "delete", "Permanently delete a job (`sco acp jobs delete`)"],
  ] as const) {
    server.registerTool(
      name,
      {
        title: `${verb[0]!.toUpperCase()}${verb.slice(1)} ACP job`,
        description: `${description}. Requires confirm: true.`,
        inputSchema: { ...workspaceShape, ...jobIdShape, ...mutationShape },
        annotations: {
          destructiveHint: true,
          idempotentHint: verb !== "start",
        },
      },
      guardTool(async (args) => {
        const argv = buildCommand(["acp", "jobs", verb], {
          flags: {
            ...globals,
            workspaceName: resolveWorkspace(context.config, args.workspace),
          },
          positional: [args.jobId],
        });
        return runScoTool(context, {
          argv,
          destructive: true,
          confirm: args.confirm,
          dryRun: args.dryRun,
        });
      }),
    );
  }
}
