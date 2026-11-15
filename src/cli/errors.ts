/**
 * Machine-readable error types shared by the CLI layer and the tool layer.
 */

export type ScoErrorCode =
  | "SCO_NOT_FOUND"
  | "SCO_TIMEOUT"
  | "SCO_EXIT"
  | "SCO_JSON"
  | "SCO_INVALID_ARGS"
  | "SCO_READ_ONLY"
  | "SCO_CONFIRM_REQUIRED"
  | "SCO_OUTPUT_LIMIT";

export class ScoError extends Error {
  readonly code: ScoErrorCode;
  readonly details: Record<string, unknown>;

  constructor(
    code: ScoErrorCode,
    message: string,
    details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "ScoError";
    this.code = code;
    this.details = details;
  }

  /** Stable single-line rendering used in tool error responses. */
  toDisplayString(): string {
    const detail = Object.entries(this.details)
      .filter(([, value]) => value !== undefined && value !== "")
      .map(([key, value]) =>
        Array.isArray(value) ? `${key}=${value.join(" ")}` : `${key}=${String(value)}`,
      )
      .join(" ");

    return detail
      ? `${this.code}: ${this.message} (${detail})`
      : `${this.code}: ${this.message}`;
  }
}

export function isScoError(error: unknown): error is ScoError {
  return error instanceof ScoError;
}

/** Convert any thrown value into a ScoError without losing the message. */
export function toScoError(error: unknown): ScoError {
  if (isScoError(error)) return error;
  if (error instanceof Error) {
    return new ScoError("SCO_EXIT", error.message);
  }
  return new ScoError("SCO_EXIT", String(error));
}
