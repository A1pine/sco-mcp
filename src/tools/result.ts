/**
 * Uniform execution + result shaping for every SCO tool.
 *
 * Tools call `runScoTool` with a ready argv. This module enforces the safety
 * model (read-only mode, destructive confirmation), normalizes failures into
 * MCP errors, and always returns both human-readable text and
 * `structuredContent` so programmatic clients do not need to scrape text.
 */

import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

import { ScoError, toScoError } from "../cli/errors.js";
import type { ScoRunResult } from "../cli/runner.js";
import type { ToolContext } from "./context.js";

/** Cap for stdout embedded in `structuredContent` (text gets its own cap). */
const STRUCTURED_STDOUT_CAP = 20_000;
/** Cap for stdout embedded in the human-readable text block. */
const TEXT_STDOUT_CAP = 60_000;

export interface RunToolOptions {
  /** Arguments after the binary, already built with `buildCommand`. */
  argv: string[];
  /** Requires `confirm: true` and is blocked by `SCO_READ_ONLY=1`. */
  destructive?: boolean;
  /** Explicit user confirmation for destructive tools. */
  confirm?: boolean;
  /** Build and return the command without executing it. */
  dryRun?: boolean;
  /** Attempt JSON parsing of stdout (default true). */
  parseJson?: boolean;
  /** Overrides the configured timeout. */
  timeoutMs?: number;
  /** Extra human-readable line rendered before the CLI output. */
  summary?: string;
}

function clip(value: string, cap: number): { text: string; clipped: boolean } {
  if (value.length <= cap) return { text: value, clipped: false };
  return {
    text: `${value.slice(0, cap)}\n… [${value.length - cap} characters clipped]`,
    clipped: true,
  };
}

function renderText(
  result: ScoRunResult,
  options: { json?: unknown; summary?: string },
): string {
  const header = `$ ${result.command}`;
  const status = result.dryRun
    ? "dry run: command not executed"
    : `exit ${result.exitCode}${result.timedOut ? " (timed out)" : ""}`;

  const body =
    options.json !== undefined
      ? JSON.stringify(options.json, null, 2)
      : clip(result.stdout.trimEnd(), TEXT_STDOUT_CAP).text;

  const parts = [header, status];
  if (options.summary) parts.push(options.summary);
  if (body) parts.push(body);
  if (result.stderr.trim()) {
    parts.push(`stderr:\n${clip(result.stderr.trimEnd(), TEXT_STDOUT_CAP).text}`);
  }
  return parts.join("\n\n");
}

function structured(result: ScoRunResult, json?: unknown): Record<string, unknown> {
  const stdout = clip(result.stdout, STRUCTURED_STDOUT_CAP);
  const stderr = clip(result.stderr, STRUCTURED_STDOUT_CAP);
  const payload: Record<string, unknown> = {
    command: result.command,
    exitCode: result.exitCode,
    stdout: stdout.text,
    stderr: stderr.text,
    truncated: result.truncated || stdout.clipped || stderr.clipped,
    dryRun: result.dryRun,
    durationMs: result.durationMs,
  };
  // `undefined` is dropped by JSON serialization on the wire, so only attach
  // the key when the CLI actually produced JSON.
  if (json !== undefined) payload.json = json;
  return payload;
}

/**
 * Extract the first JSON document from mixed output.
 *
 * SCO commands sometimes print warnings before the JSON body, so the parser
 * falls back to a brace/bracket-balanced scan that ignores braces inside
 * strings.
 */
export function extractJson(raw: string): unknown | undefined {
  const text = raw.trim();
  if (!text) return undefined;

  try {
    return JSON.parse(text);
  } catch {
    // fall through to the balanced scan
  }

  const start = Math.min(
    ...[text.indexOf("{"), text.indexOf("[")].filter((index) => index >= 0),
  );
  if (!Number.isFinite(start) || start < 0) return undefined;

  const open = text[start];
  const close = open === "{" ? "}" : "]";
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = start; index < text.length; index += 1) {
    const char = text[index];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === open) depth += 1;
    if (char === close) {
      depth -= 1;
      if (depth === 0) {
        const candidate = text.slice(start, index + 1);
        try {
          return JSON.parse(candidate);
        } catch {
          return undefined;
        }
      }
    }
  }

  return undefined;
}

/**
 * Wrap a tool handler so any thrown `ScoError` (validation, missing config,
 * runner failure) becomes a structured tool error instead of a bare protocol
 * error. Keeps every module's failure shape identical.
 */
export function guardTool<Args>(
  handler: (args: Args) => Promise<CallToolResult>,
): (args: Args) => Promise<CallToolResult> {
  return async (args: Args) => {
    try {
      return await handler(args);
    } catch (error) {
      return failureResult(toScoError(error));
    }
  };
}

export function failureResult(error: ScoError): CallToolResult {
  const structuredContent = {
    command: String(error.details.command ?? ""),
    exitCode: -1,
    stdout: "",
    stderr: String(error.details.stderr ?? ""),
    truncated: false,
    dryRun: Boolean(error.details.dryRun ?? false),
    durationMs: 0,
    errorCode: error.code,
  };
  return {
    isError: true,
    content: [{ type: "text", text: error.toDisplayString() }],
    structuredContent,
  };
}

/**
 * Turn a CLI failure into an actionable hint.
 *
 * The wrapper sees every failure verbatim, so it is the cheapest place to
 * translate the CLI's terse errors into the next step a caller should take.
 */
export function diagnoseFailure(result: ScoRunResult): string | undefined {
  const output = `${result.stderr}\n${result.stdout}`;
  if (/unknown command|no such command/i.test(output)) {
    return "the installed CLI does not expose this subcommand; call sco_capabilities to list what this version supports (components are versioned independently of the docs)";
  }
  if (/SubscriptionName is required/i.test(output)) {
    return "the active profile has no subscription; pass SCO_SUBSCRIPTION or select a profile with sco_config_profiles_describe";
  }
  if (/\b401\b|Unauthorized|ExpiredToken|InvalidAccessKey/i.test(output)) {
    return "credentials were rejected; refresh the profile and re-run sco_doctor";
  }
  if (/\b403\b|Forbidden/i.test(output)) {
    return "the profile is authenticated but not permitted to touch this resource";
  }
  return undefined;
}

export async function runScoTool(
  context: ToolContext,
  options: RunToolOptions,
): Promise<CallToolResult> {
  const { config, runner } = context;
  // A dry run never spawns anything, so it needs neither confirmation nor a
  // read-only exemption. Preview must work before confirming, otherwise the
  // caller cannot inspect the argv it is being asked to approve.
  const previewing = options.dryRun === true;

  try {
    if (options.destructive && !previewing) {
      if (config.readOnly) {
        throw new ScoError(
          "SCO_READ_ONLY",
          "mutating commands are disabled because SCO_READ_ONLY is set",
          { command: options.argv.join(" "), argv: options.argv },
        );
      }
      if (options.confirm !== true) {
        throw new ScoError(
          "SCO_CONFIRM_REQUIRED",
          "this command mutates SCO state; re-run with confirm: true to execute it",
          { command: options.argv.join(" "), argv: options.argv },
        );
      }
    }

    const result = await runner.run({
      argv: options.argv,
      dryRun: options.dryRun ?? false,
      timeoutMs: options.timeoutMs,
    });

    const json =
      options.parseJson === false ? undefined : extractJson(result.stdout);

    if (!result.dryRun && result.exitCode !== 0) {
      const hint = diagnoseFailure(result);
      const payload = structured(result, json);
      if (hint) payload.hint = hint;
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: [
              renderText(result, { json, summary: options.summary }),
              hint ? `hint: ${hint}` : undefined,
            ]
              .filter((part): part is string => part !== undefined)
              .join("\n\n"),
          },
        ],
        structuredContent: payload,
      };
    }

    return {
      content: [
        {
          type: "text",
          text: renderText(result, { json, summary: options.summary }),
        },
      ],
      structuredContent: structured(result, json),
    };
  } catch (error) {
    return failureResult(toScoError(error));
  }
}
