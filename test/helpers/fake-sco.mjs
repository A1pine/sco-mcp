#!/usr/bin/env node
/**
 * Test double for the real `sco` binary.
 *
 * Behaviour is selected by the first argument so tests can exercise exit codes,
 * JSON output, garbage output, large output and hangs without a network or a
 * real SCO installation. If $SCO_FAKE_LOG is set, every invocation appends one
 * JSON line `{argv, cwd}` to that file.
 */

import { appendFileSync, writeFileSync } from "node:fs";

const argv = process.argv.slice(2);
const log = process.env.SCO_FAKE_LOG;

if (log) {
  appendFileSync(log, `${JSON.stringify({ argv, cwd: process.cwd() })}\n`);
}

const scenario = argv[0] ?? "echo";

/** Help text mirrors the two layouts the real components emit. */
const HELP = {
  acp: [
    "  ## Available Commands",
    "",
    "  • jobs        Manage jobs",
    "",
    "  ## Flags",
    "",
    "  • -h, --help  Help for acp",
    "",
  ].join("\n"),
  ccr: [
    "Available Commands:",
    "  help        Help about any command",
    "  images      List and get images for ccr.",
    "  labels      Create and manage labels for ccr repository.",
    "  namespaces  List and get namespaces for ccr.",
    "  version     Print ccr version",
    "",
    "Flags:",
    "  -h, --help  help for ccr",
    "",
  ].join("\n"),
  broken: "something went wrong\n",
};

if (argv[1] === "--help") {
  process.stdout.write(HELP[scenario] ?? "Available Commands:\n  help  Help\n\nFlags:\n");
} else switch (scenario) {
  case "echo": {
    process.stdout.write(`${JSON.stringify({ argv })}\n`);
    break;
  }
  case "fail": {
    process.stderr.write(`boom: ${argv.slice(1).join(" ")}\n`);
    process.exitCode = Number(argv[1] ?? 3);
    break;
  }
  case "sleep": {
    const ms = Number(argv[1] ?? 1000);
    setTimeout(() => {
      process.stdout.write("slept\n");
    }, ms);
    break;
  }
  case "flood": {
    const bytes = Number(argv[1] ?? 10_000);
    process.stdout.write("x".repeat(bytes));
    break;
  }
  case "garbage": {
    process.stdout.write("not json at all\nsecond line\n");
    break;
  }
  case "mixed": {
    process.stdout.write("warning: something happened\n{\"ok\":true,\"items\":[1,2]}\n");
    break;
  }
  case "version": {
    process.stdout.write("sco version v9.9.9-fake\n");
    break;
  }
  case "stubborn": {
    // Ignores SIGTERM so the runner has to escalate to SIGKILL.
    process.on("SIGTERM", () => {});
    setInterval(() => {}, 1_000);
    break;
  }
  case "orphan": {
    // Mimics the real launcher: a descendant keeps the inherited pipes open
    // even after this process is killed.
    const { spawn } = await import("node:child_process");
    const grandchild = spawn(
      process.execPath,
      ["-e", "setTimeout(() => {}, 60000)"],
      { stdio: ["ignore", "inherit", "inherit"], detached: true },
    );
    grandchild.unref();
    if (process.env.SCO_FAKE_PIDFILE) {
      writeFileSync(process.env.SCO_FAKE_PIDFILE, String(grandchild.pid));
    }
    process.on("SIGTERM", () => {});
    setInterval(() => {}, 1_000);
    break;
  }
  case "writefile": {
    writeFileSync(argv[1], argv[2] ?? "");
    break;
  }
  default: {
    process.stdout.write(`${JSON.stringify({ argv })}\n`);
    break;
  }
}
