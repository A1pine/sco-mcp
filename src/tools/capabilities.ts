/**
 * Capability probe.
 *
 * The packaged `sco` ships each area as an independently versioned component,
 * so a doc set can be newer than what is installed (for example `sco ccr
 * builds` does not exist on sco-ccr v1.2.0). Rather than letting a caller
 * discover that from "unknown command", expose what this installation actually
 * accepts.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { runScoTool, guardTool } from "./result.js";
import type { ToolContext } from "./context.js";

/** Areas the CLI groups commands under; `jobs`/`apps`/`clusters` live below. */
export const SCO_GROUPS = ["acp", "aec2", "afs", "cci", "ccr"] as const;

/** Subcommand words that are CLI plumbing rather than SCO operations. */
const PLUMBING = new Set(["help", "completion", "version"]);

/**
 * Pull subcommand names out of `sco <group> --help`.
 *
 * Two layouts exist in the wild: a rendered markdown list (`• jobs  Manage
 * jobs`) and a plain table (`  images   List and get images`). Both are read
 * until the flag section begins.
 */
export function parseSubcommands(help: string): string[] {
  const lines = help.split("\n");
  const start = lines.findIndex((line) => /Available Commands/i.test(line));
  if (start < 0) return [];

  const found = new Set<string>();
  for (const line of lines.slice(start + 1)) {
    if (/^\s*(##\s*)?Flags/i.test(line) || /Available Commands/i.test(line)) break;

    const bullet = line.match(/^\s*•\s+(\S+)/);
    const table = line.match(/^\s{2,}([A-Za-z][\w-]*)(\s{2,}|$)/);
    const name = bullet?.[1] ?? table?.[1];
    if (!name || !/^[a-z][a-z0-9-]*$/.test(name)) continue;
    if (PLUMBING.has(name)) continue;
    found.add(name);
  }
  return [...found].sort();
}

interface GroupReport {
  group: string;
  ok: boolean;
  commands: string[];
  error?: string;
}

export function registerCapabilityTools(
  server: McpServer,
  context: ToolContext,
): void {
  server.registerTool(
    "sco_capabilities",
    {
      title: "Probe installed CLI capabilities",
      description:
        "Report which subcommands this `sco` installation actually exposes for each area (`sco <group> --help`). Use it when a command fails with `unknown command`: the packaged components are versioned separately, so a documented subcommand may be missing (e.g. `sco ccr builds` on sco-ccr v1.2.0).",
      inputSchema: {
        groups: z
          .array(z.enum(SCO_GROUPS))
          .optional()
          .describe("Areas to probe (default: all of them)"),
      },
    },
    guardTool(async (args) => {
      const groups = args.groups ?? [...SCO_GROUPS];
      const reports: GroupReport[] = [];

      for (const group of groups) {
        const result = await runScoTool(context, {
          argv: [group, "--help"],
          parseJson: false,
        });
        const payload = (result.structuredContent ?? {}) as {
          stdout?: string;
          stderr?: string;
          exitCode?: number;
        };
        const text = `${payload.stdout ?? ""}${payload.stderr ?? ""}`;
        const commands = parseSubcommands(text);
        const ok = result.isError !== true && payload.exitCode === 0 && commands.length > 0;
        reports.push({
          group,
          ok,
          commands,
          ...(ok ? {} : { error: text.trim().split("\n").slice(-2).join(" ").slice(0, 300) }),
        });
      }

      const lines = reports.map((report) =>
        report.ok
          ? `${report.group}: ${report.commands.join(", ")}`
          : `${report.group}: unavailable (${report.error ?? "no help output"})`,
      );
      const missing = reports.filter((report) => !report.ok);

      return {
        isError: missing.length === reports.length,
        content: [
          {
            type: "text",
            text: ["$ sco <group> --help", ...lines].join("\n"),
          },
        ],
        structuredContent: {
          command: "sco <group> --help",
          exitCode: missing.length === reports.length ? 1 : 0,
          stdout: lines.join("\n"),
          stderr: "",
          truncated: false,
          dryRun: false,
          durationMs: 0,
          groups: reports,
        },
      };
    }),
  );
}
