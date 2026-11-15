/**
 * Diagnostics tools: answer "is the CLI installed, configured and reachable?"
 * before any expensive or mutating operation is attempted.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { buildCommand } from "../cli/args.js";
import { globalFlags } from "../config.js";
import type { ToolContext } from "./context.js";
import { runScoTool } from "./result.js";

export function registerDiagnosticsTools(
  server: McpServer,
  context: ToolContext,
): void {
  const globals = globalFlags(context.config);

  server.registerTool(
    "sco_version",
    {
      title: "SCO CLI version",
      description:
        "Print the installed `sco` CLI version. Use this first when diagnosing connectivity or compatibility problems.",
      inputSchema: {},
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async () =>
      runScoTool(context, {
        argv: buildCommand(["version"], { flags: globals }),
      }),
  );

  server.registerTool(
    "sco_config_list",
    {
      title: "List SCO CLI configuration",
      description:
        "Show the active `sco` configuration (profiles, subscription, workspace defaults). Equivalent to `sco config list`.",
      inputSchema: {},
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async () =>
      runScoTool(context, {
        argv: buildCommand(["config", "list"], { flags: globals }),
      }),
  );

  server.registerTool(
    "sco_config_get",
    {
      title: "Read one SCO configuration property",
      description:
        "Read a single configuration property, e.g. `aec2.subscription` or `zone`. Equivalent to `sco config get SECTION.PROPERTY`.",
      inputSchema: {
        property: z
          .string()
          .min(1)
          .describe("Property path such as `zone` or `aec2.subscription`"),
      },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ property }) =>
      runScoTool(context, {
        argv: buildCommand(["config", "get"], {
          flags: globals,
          positional: [property],
        }),
      }),
  );

  server.registerTool(
    "sco_config_profiles_list",
    {
      title: "List SCO CLI profiles",
      description: "List configured CLI profiles. Equivalent to `sco config profiles list`.",
      inputSchema: {},
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async () =>
      runScoTool(context, {
        argv: buildCommand(["config", "profiles", "list"], { flags: globals }),
      }),
  );

  server.registerTool(
    "sco_config_profiles_describe",
    {
      title: "Describe an SCO CLI profile",
      description:
        "Show the properties of one profile. Equivalent to `sco config profiles describe PROFILE_NAME`.",
      inputSchema: {
        profileName: z.string().min(1).describe("Profile name to describe"),
      },
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async ({ profileName }) =>
      runScoTool(context, {
        argv: buildCommand(["config", "profiles", "describe"], {
          flags: globals,
          positional: [profileName],
        }),
      }),
  );

  server.registerTool(
    "sco_doctor",
    {
      title: "Diagnose the SCO environment",
      description:
        "Run a fast health check: CLI version, active configuration and profile list. Returns a combined report plus per-check exit codes and stderr, and never mutates state.",
      inputSchema: {},
      annotations: { readOnlyHint: true, idempotentHint: true },
    },
    async () => {
      const checks = [
        { name: "version", argv: buildCommand(["version"], { flags: globals }) },
        { name: "config", argv: buildCommand(["config", "list"], { flags: globals }) },
        {
          name: "profiles",
          argv: buildCommand(["config", "profiles", "list"], { flags: globals }),
          },
      ] as const;

      const outcomes = await Promise.allSettled(
        checks.map((check) =>
          context.runner.run({ argv: [...check.argv], timeoutMs: 20_000 }),
        ),
      );

      const report: Record<string, unknown> = {
        bin: context.config.bin,
        readOnly: context.config.readOnly,
        timeoutMs: context.config.timeoutMs,
      };

      checks.forEach((check, index) => {
        const outcome = outcomes[index];
        if (!outcome) return;
        if (outcome.status === "rejected") {
          report[check.name] = { ok: false, error: String(outcome.reason) };
          return;
        }
        const { exitCode, stdout, stderr } = outcome.value;
        report[check.name] = {
          ok: exitCode === 0,
          exitCode,
          stdout: stdout.trim(),
          stderr: stderr.trim(),
        };
      });

      const ok = checks.every((check, index) => {
        const outcome = outcomes[index];
        return (
          outcome?.status === "fulfilled" && outcome.value.exitCode === 0
        );
      });
      report.ok = ok;

      return {
        content: [{ type: "text", text: JSON.stringify(report, null, 2) }],
        structuredContent: report,
        isError: !ok,
      };
    },
  );
}
