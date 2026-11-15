/**
 * Minimal deterministic YAML emitter.
 *
 * The SCO CLI accepts YAML config files (CCI apps, and later CCR builds). Rather
 * than hand-writing YAML in the tool layer, tools build a plain object and let
 * this emitter serialize it. Output is intentionally boring and fully quoted so
 * that values like `"12"`, `"true"` or `"a: b"` keep their string type and can
 * never change the document structure.
 */

export type YamlScalar = string | number | boolean | null;
export type YamlValue = YamlScalar | YamlValue[] | { [key: string]: YamlValue };

const INDENT = 2;

function scalar(value: YamlScalar): string {
  if (value === null) return "null";
  // JSON string syntax is a valid subset of YAML double-quoted scalars.
  if (typeof value === "string") return JSON.stringify(value);
  return String(value);
}

function isMapping(value: YamlValue): value is { [key: string]: YamlValue } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function emitMapping(
  mapping: { [key: string]: YamlValue },
  indent: number,
): string[] {
  const pad = " ".repeat(indent);
  const lines: string[] = [];

  for (const [key, value] of Object.entries(mapping)) {
    if (Array.isArray(value)) {
      if (value.length === 0) {
        lines.push(`${pad}${key}: []`);
        continue;
      }
      lines.push(`${pad}${key}:`);
      lines.push(...emitSequence(value, indent + INDENT));
      continue;
    }

    if (isMapping(value)) {
      if (Object.keys(value).length === 0) {
        lines.push(`${pad}${key}: {}`);
        continue;
      }
      lines.push(`${pad}${key}:`);
      lines.push(...emitMapping(value, indent + INDENT));
      continue;
    }

    lines.push(`${pad}${key}: ${scalar(value)}`);
  }

  return lines;
}

function emitSequence(sequence: YamlValue[], indent: number): string[] {
  const pad = " ".repeat(indent);
  const lines: string[] = [];

  for (const item of sequence) {
    if (Array.isArray(item)) {
      throw new TypeError("nested YAML sequences are not supported");
    }
    if (isMapping(item)) {
      const inner = emitMapping(item, indent + INDENT);
      if (inner.length === 0) {
        lines.push(`${pad}- {}`);
        continue;
      }
      // Promote the first entry onto the `- ` line.
      lines.push(`${pad}- ${inner[0]!.slice(indent + INDENT)}`);
      lines.push(...inner.slice(1));
      continue;
    }
    lines.push(`${pad}- ${scalar(item)}`);
  }

  return lines;
}

/** Serialize a mapping to YAML, ending with a trailing newline. */
export function toYaml(mapping: { [key: string]: YamlValue }): string {
  return `${emitMapping(mapping, 0).join("\n")}\n`;
}
