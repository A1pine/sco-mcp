/**
 * Shared tool-layer context. Tools never construct their own runner, which
 * keeps them testable with an in-memory fake and single-sourced on config.
 */

import type { ScoRunner } from "../cli/runner.js";
import type { ScoMcpConfig } from "../config.js";

export interface ToolContext {
  readonly config: ScoMcpConfig;
  readonly runner: ScoRunner;
}
