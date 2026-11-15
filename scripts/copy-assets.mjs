#!/usr/bin/env node
/**
 * Copy non-TypeScript test assets into dist so compiled tests resolve them
 * relative to their own location (`new URL("./helpers/...", import.meta.url)`).
 */

import { cp, chmod } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const source = join(root, "test", "helpers");
const target = join(root, "dist", "test", "helpers");

await cp(source, target, { recursive: true });
await chmod(join(target, "fake-sco.mjs"), 0o755);
