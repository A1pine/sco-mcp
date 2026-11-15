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

switch (scenario) {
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
  case "writefile": {
    writeFileSync(argv[1], argv[2] ?? "");
    break;
  }
  default: {
    process.stdout.write(`${JSON.stringify({ argv })}\n`);
    break;
  }
}
