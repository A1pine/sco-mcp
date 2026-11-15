/**
 * Deterministic `argv` construction for the `sco` CLI.
 *
 * The builder never invokes a shell: callers pass a structured object and get a
 * string array that can be handed straight to `child_process.spawn`.
 */

/** A single flag value. Arrays are rendered as comma-separated lists. */
export type ArgValue =
  | string
  | number
  | boolean
  | readonly (string | number)[]
  | null
  | undefined;

export interface BuildArgsInput {
  /** Long flags keyed by logical name (`jobName`, `dir_path`, or `job-name`). */
  flags?: Record<string, ArgValue>;
  /** Positional arguments, appended after the flags in declaration order. */
  positional?: readonly (string | number)[];
}

/**
 * Convert a logical flag name to its CLI spelling.
 *
 * `jobName` -> `job-name`, `dirPath` -> `dir-path`, `job-name` -> `job-name`.
 * Underscores and spaces are treated as word separators.
 */
export function toFlagName(name: string): string {
  return name
    .replace(/^[-]+/, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[_\s]+/g, "-")
    .toLowerCase();
}

function renderValue(value: string | number): string {
  return typeof value === "number" ? String(value) : value;
}

/**
 * Render a structured invocation into an argv array.
 *
 * - `undefined` / `null` / `false` are omitted (absent flag).
 * - `true` emits the bare flag (`--follow`).
 * - arrays become comma-separated lists (`--storage-mount a,b`).
 * - numbers are stringified without locale formatting.
 */
export function buildArgs(input: BuildArgsInput = {}): string[] {
  const argv: string[] = [];

  for (const [rawName, value] of Object.entries(input.flags ?? {})) {
    if (value === undefined || value === null || value === false) continue;

    const flag = rawName.startsWith("-") ? rawName : `--${toFlagName(rawName)}`;

    if (value === true) {
      argv.push(flag);
      continue;
    }

    if (typeof value === "object") {
      if (value.length === 0) continue;
      argv.push(`${flag}=${value.map(renderValue).join(",")}`);
      continue;
    }

    argv.push(`${flag}=${renderValue(value)}`);
  }

  for (const value of input.positional ?? []) {
    argv.push(renderValue(value));
  }

  return argv;
}

/**
 * Append flags and positionals to an existing command path.
 *
 * `buildCommand(["acp", "jobs", "describe"], { flags, positional })`
 */
export function buildCommand(
  path: readonly string[],
  input: BuildArgsInput = {},
): string[] {
  return [...path, ...buildArgs(input)];
}
