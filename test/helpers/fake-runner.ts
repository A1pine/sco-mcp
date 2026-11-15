import type {
  ScoRunRequest,
  ScoRunResult,
  ScoRunner,
} from "../../src/cli/runner.js";

export type FakeHandler = (
  request: ScoRunRequest,
) => Partial<ScoRunResult> | Promise<Partial<ScoRunResult>>;

/**
 * In-memory runner: records every request and replays scripted results, so
 * tests assert exact argv without spawning processes.
 */
export class FakeRunner implements ScoRunner {
  readonly bin = "sco";
  readonly requests: ScoRunRequest[] = [];

  constructor(private readonly handler: FakeHandler = () => ({})) {}

  async run(request: ScoRunRequest): Promise<ScoRunResult> {
    this.requests.push(request);
    const partial = await this.handler(request);
    return {
      argv: request.argv,
      command: ["sco", ...request.argv].join(" "),
      exitCode: 0,
      stdout: "",
      stderr: "",
      durationMs: 1,
      truncated: false,
      timedOut: false,
      dryRun: request.dryRun ?? false,
      ...partial,
    };
  }

  lastRequest(): ScoRunRequest {
    const request = this.requests.at(-1);
    if (!request) throw new Error("no CLI invocation recorded");
    return request;
  }
}
