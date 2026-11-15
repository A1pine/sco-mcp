/**
 * `sco_raw`: a guarded pass-through to the CLI.
 *
 * The typed tools cover the documented surface, but SCO ships new verbs faster
 * than this package. The escape hatch is opt-in (`SCO_ALLOW_RAW=1`), never runs
 * through a shell, and still respects the safety model: mutating verbs require
 * confirm: true and are refused in read-only mode.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { ScoError, toScoError } from "../cli/errors.js";
import type { ToolContext } from "./context.js";
import { failureResult, runScoTool } from "./result.js";
import { mutationShape } from "./sco-flags.js";

/**
 * Verbs that change remote state. Matching by word (not position) is
 * deliberately conservative: a false positive only asks for confirmation,
 * while a false negative would mutate without consent.
 */
const MUTATING_VERBS = new Set([
  "activate",
  "add-node",
  "cancel",
  "copy",
  "create",
  "delete",
  "delete-node",
  "disable-node",
  "enable-node",
  "exec",
  "push",
  "rename",
  "restart",
  "resume",
  "start",
  "stop",
  "suspend",
  "update",
  "upload",
]);

/** Flags that make the CLI block until interrupted; useless over MCP. */
const BLOCKING_FLAGS = new Set(["--follow"]);

export type RawVerbClass = "read-only" | "mutating";

/** Classify a raw argv by the verbs it contains. */
export function classifyRawArgv(argv: readonly string[]): RawVerbClass {
  const words = argv.filter((token) => !token.startsWith("-"));
  return words.some((word) => MUTATING_VERBS.has(word.toLowerCase()))
    ? "mutating"
    : "read-only";
}

function validateRawArgv(argv: readonly string[]): void {
  if (argv.length === 0) {
    throw new ScoError("SCO_INVALID_ARGS", "argv must contain at least one subcommand");
  }
  const [first] = argv;
  if (!first || first.startsWith("-")) {
    throw new ScoError(
      "SCO_INVALID_ARGS",
      `argv must start with an sco subcommand, received "${first}"`,
    );
  }
  const blocking = argv.find((token) => BLOCKING_FLAGS.has(token));
  if (blocking) {
    throw new ScoError(
      "SCO_INVALID_ARGS",
      `${blocking} would block until interrupted; use sco_acp_job_logs or --output instead`,
    );
  }
}

export function registerRawTool(server: McpServer, context: ToolContext): void {
  if (!context.config.allowRaw) return;

  server.registerTool(
    "sco_raw",
    {
      title: "Run an arbitrary SCO command",
      description:
        "Pass-through to the SCO CLI for verbs the typed tools do not cover (`SCO_ALLOW_RAW=1`). argv is executed without a shell; mutating verbs require confirm: true. Prefer the typed tools when one exists.",
      inputSchema: {
        argv: z
          .array(z.string())
          .min(1)
          .describe('Arguments after the binary, e.g. ["acp","jobs","list"]'),
        ...mutationShape,
        timeoutMs: z
          .number()
          .int()
          .min(1)
          .max(1_800_000)
          .optional()
          .describe("Override the configured timeout"),
        parseJson: z
          .boolean()
          .default(true)
          .describe("Parse stdout as JSON when it looks like JSON"),
      },
    },
    async (args) => {
      try {
        validateRawArgv(args.argv);
        const verbClass = classifyRawArgv(args.argv);
        return await runScoTool(context, {
          argv: args.argv,
          destructive: verbClass === "mutating",
          confirm: args.confirm,
          dryRun: args.dryRun,
          timeoutMs: args.timeoutMs,
          parseJson: args.parseJson,
          summary:
            verbClass === "mutating"
              ? "classified as mutating: confirmed by the caller"
              : undefined,
        });
      } catch (error) {
        return failureResult(toScoError(error));
      }
    },
  );
}
