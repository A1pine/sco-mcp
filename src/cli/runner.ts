/**
 * Process runner for the `sco` CLI.
 *
 * Design notes:
 * - `spawn` is used without a shell, so no argument can be reinterpreted by sh.
 * - Output is captured with a hard byte cap to protect the MCP host context.
 * - Timeouts escalate SIGTERM -> SIGKILL against the whole process group, and a
 *   final deadline settles the promise even if a surviving process keeps the
 *   pipes open. `sco` is a launcher that forks a runtime, so killing only the
 *   direct child would leave the server waiting for EOF forever.
 * - Non-zero exit codes are returned, not thrown; the tool layer decides whether
 *   a given command is allowed to fail (e.g. `describe` of a missing job).
 */

import { spawn } from "node:child_process";

import { ScoError } from "./errors.js";

export interface ScoRunRequest {
  /** Arguments passed after the binary, e.g. `["acp", "jobs", "list"]`. */
  argv: string[];
  /** Working directory for the call. */
  cwd?: string;
  /** Extra environment variables merged over `process.env`. */
  env?: Record<string, string>;
  /** Overrides the runner default timeout. */
  timeoutMs?: number;
  /** Overrides the runner default output cap (per stream). */
  maxOutputBytes?: number;
  /** Return the argv without spawning anything. */
  dryRun?: boolean;
}

export interface ScoRunResult {
  /** Arguments exactly as invoked (without the binary). */
  argv: string[];
  /** Human-readable command line, safe for display (no shell quoting needed). */
  command: string;
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
  /** True when stdout or stderr hit the byte cap and was clipped. */
  truncated: boolean;
  timedOut: boolean;
  dryRun: boolean;
}

export interface ScoRunnerOptions {
  /** Executable name or absolute path. */
  bin: string;
  defaultTimeoutMs: number;
  maxOutputBytes: number;
  /** Base environment; defaults to `process.env`. */
  env?: NodeJS.ProcessEnv;
  /** Grace period between SIGTERM and SIGKILL. */
  killGraceMs?: number;
}

export interface ScoRunner {
  readonly bin: string;
  run(request: ScoRunRequest): Promise<ScoRunResult>;
}

const DEFAULT_KILL_GRACE_MS = 2_000;

function shellSafeDisplay(argv: readonly string[]): string {
  return argv
    .map((part) =>
      /^[A-Za-z0-9_./:=@%+-]+$/.test(part) ? part : JSON.stringify(part),
    )
    .join(" ");
}

export class CliRunner implements ScoRunner {
  readonly bin: string;

  private readonly defaultTimeoutMs: number;
  private readonly maxOutputBytes: number;
  private readonly baseEnv: NodeJS.ProcessEnv;
  private readonly killGraceMs: number;

  constructor(options: ScoRunnerOptions) {
    this.bin = options.bin;
    this.defaultTimeoutMs = options.defaultTimeoutMs;
    this.maxOutputBytes = options.maxOutputBytes;
    this.baseEnv = options.env ?? process.env;
    this.killGraceMs = options.killGraceMs ?? DEFAULT_KILL_GRACE_MS;
  }

  async run(request: ScoRunRequest): Promise<ScoRunResult> {
    const startedAt = Date.now();
    const command = shellSafeDisplay([this.bin, ...request.argv]);

    if (request.dryRun) {
      return {
        argv: [...request.argv],
        command,
        exitCode: 0,
        stdout: "",
        stderr: "",
        durationMs: 0,
        truncated: false,
        timedOut: false,
        dryRun: true,
      };
    }

    const timeoutMs = request.timeoutMs ?? this.defaultTimeoutMs;
    const limit = request.maxOutputBytes ?? this.maxOutputBytes;

    return await new Promise<ScoRunResult>((resolve, reject) => {
      // `sco` is a launcher that forks a runtime child. Running it in its own
      // process group lets a timeout take down that child too, instead of
      // leaving it holding our pipes open.
      const useProcessGroup = process.platform !== "win32";

      let child: ReturnType<typeof spawn>;
      try {
        child = spawn(this.bin, request.argv, {
          cwd: request.cwd,
          env: { ...this.baseEnv, ...request.env },
          shell: false,
          stdio: ["ignore", "pipe", "pipe"],
          detached: useProcessGroup,
        });
      } catch (error) {
        reject(this.spawnError(error, command));
        return;
      }

      const outChunks: Buffer[] = [];
      const errChunks: Buffer[] = [];
      let outBytes = 0;
      let errBytes = 0;
      let truncated = false;
      let timedOut = false;
      let settled = false;

      const collect = (chunks: Buffer[], chunk: Buffer, current: number): number => {
        const remaining = limit - current;
        if (remaining <= 0) {
          truncated = true;
          return current;
        }
        if (chunk.length > remaining) {
          chunks.push(chunk.subarray(0, remaining));
          truncated = true;
          return limit;
        }
        chunks.push(chunk);
        return current + chunk.length;
      };

      child.stdout?.on("data", (chunk: Buffer) => {
        outBytes = collect(outChunks, chunk, outBytes);
      });
      child.stderr?.on("data", (chunk: Buffer) => {
        errBytes = collect(errChunks, chunk, errBytes);
      });

      const terminate = (signal: NodeJS.Signals): void => {
        const pid = child.pid;
        if (pid === undefined) return;
        try {
          if (useProcessGroup) process.kill(-pid, signal);
          else child.kill(signal);
        } catch {
          try {
            child.kill(signal);
          } catch {
            // Already gone.
          }
        }
      };

      const timeoutError = (): ScoError =>
        new ScoError("SCO_TIMEOUT", `sco command timed out after ${timeoutMs}ms`, {
          command,
          timeoutMs,
        });

      const timers: NodeJS.Timeout[] = [];
      const abortTimeout = (): void => {
        if (settled) return;
        settled = true;
        for (const timer of timers) clearTimeout(timer);
        reject(timeoutError());
      };

      const killTimer = setTimeout(() => {
        timedOut = true;
        terminate("SIGTERM");
        const hardKill = setTimeout(() => {
          terminate("SIGKILL");
          // A process that escaped our group can still hold the pipes open, so
          // settle on a deadline instead of waiting for an EOF that never comes.
          timers.push(setTimeout(abortTimeout, this.killGraceMs + 1_000));
        }, this.killGraceMs);
        timers.push(hardKill);
      }, timeoutMs);
      timers.push(killTimer);
      for (const timer of timers) timer.unref();

      const finish = (exitCode: number): void => {
        if (settled) return;
        settled = true;
        for (const timer of timers) clearTimeout(timer);
        resolve({
          argv: [...request.argv],
          command,
          exitCode,
          stdout: Buffer.concat(outChunks).toString("utf8"),
          stderr: Buffer.concat(errChunks).toString("utf8"),
          durationMs: Date.now() - startedAt,
          truncated,
          timedOut,
          dryRun: false,
        });
      };

      child.on("error", (error: NodeJS.ErrnoException) => {
        if (settled) return;
        settled = true;
        for (const timer of timers) clearTimeout(timer);
        reject(this.spawnError(error, command));
      });

      // Exit can arrive long before close when a descendant keeps the pipes
      // open; a timed-out run never needs to wait for that.
      child.on("exit", () => {
        if (timedOut) abortTimeout();
      });

      child.on("close", (code, signal) => {
        if (timedOut) {
          abortTimeout();
          return;
        }
        if (signal && code === null) {
          settled = true;
          for (const timer of timers) clearTimeout(timer);
          reject(
            new ScoError("SCO_EXIT", `sco command terminated by signal ${signal}`, {
              command,
              signal,
            }),
          );
          return;
        }
        finish(code ?? -1);
      });
    });
  }

  private spawnError(error: unknown, command: string): ScoError {
    const errno = error as NodeJS.ErrnoException;
    if (errno?.code === "ENOENT") {
      return new ScoError(
        "SCO_NOT_FOUND",
        `sco executable not found: ${this.bin}. Install it or set SCO_BIN.`,
        { command, bin: this.bin },
      );
    }
    return new ScoError("SCO_EXIT", errno?.message ?? "failed to spawn sco", {
      command,
      bin: this.bin,
    });
  }
}

export { shellSafeDisplay };
