# sco-mcp — Feature Plan

Goal: turn the `sco-control` skill into a production-grade MCP server that exposes the
SenseCore SCO CLI (`sco`) as typed tools, without re-implementing the HTTP API.

## 1. Design principles

1. **The CLI is the source of truth.** Auth, profiles, config precedence and API
   compatibility stay inside `sco`; the server only composes argv and parses output.
2. **Typed over generic.** Every high-frequency command gets a first-class tool with a
   Zod schema, validation and documented defaults. A guarded `sco_raw` escape hatch
   covers the long tail (IAM/ECP/SRM/CMS/...) without hardcoding it.
3. **Safe by default.** Mutating tools require an explicit `confirm: true`, and
   `SCO_READ_ONLY=1` disables them entirely. Secrets are never echoed.
4. **Deterministic.** No network at import time; no global mutable state; a single
   injectable `ScoRunner` so tests never touch the real CLI.
5. **Every behaviour has a test.** The fake `sco` stub records argv and replays
   fixtures, so argument construction is asserted byte-for-byte.

## 2. Feature points

### 2.1 Configuration (`src/config.ts`)

| Env var | Purpose | Default |
| --- | --- | --- |
| `SCO_BIN` | CLI executable | `sco` |
| `SCO_WORKSPACE` | default `--workspace-name` | unset |
| `SCO_AEC2` | default `--aec2-name` | unset |
| `SCO_PROFILE` | default `--profile` | unset |
| `SCO_SUBSCRIPTION` | default `--subscription` | unset |
| `SCO_RESOURCE_GROUP` | default `--resource-group` | unset |
| `SCO_TIMEOUT_MS` | per-invocation timeout | `120000` |
| `SCO_MAX_OUTPUT_BYTES` | captured stdout/stderr cap | `1048576` |
| `SCO_READ_ONLY` | block mutations | `false` |
| `SCO_ALLOW_RAW` | enable `sco_raw` | `true` |

Explicit tool arguments always win over environment defaults.

### 2.2 CLI layer (`src/cli/`)

- `args.ts` — flag builder: skips `undefined`, renders booleans as presence flags,
  maps camelCase → `--kebab-case`, renders arrays as comma lists, and supports
  positional arguments.
- `runner.ts` — `spawn` without a shell (no injection), hard timeout with
  `SIGTERM`→`SIGKILL` escalation, capped capture, exit-code propagation, and a
  `dryRun` mode that returns the argv instead of executing.
- `result.ts` — normalizes into `{command, argv, exitCode, stdout, stderr, json?, truncated}`,
  lenient JSON extraction (whole body, then first `{`/`[` block).
- `errors.ts` — `ScoError` with machine-readable `code`
  (`SCO_NOT_FOUND`, `SCO_TIMEOUT`, `SCO_EXIT`, `SCO_JSON`, `READ_ONLY`, `CONFIRM_REQUIRED`).

### 2.3 Tool catalogue

**Diagnostics** — `sco_version`, `sco_doctor` (binary, version, config, profiles),
`sco_config_list`, `sco_config_get`, `sco_config_profiles_list`,
`sco_config_profiles_describe`.

**ACP jobs** — `acp_job_create`, `acp_job_list`, `acp_job_describe`,
`acp_job_workers`, `acp_job_logs`, `acp_job_exec`, `acp_job_copy`,
`acp_job_stop`, `acp_job_start`, `acp_job_delete`.

**CCI apps** — `cci_app_list`, `cci_app_describe`, `cci_app_create`,
`cci_app_update`, `cci_app_start`, `cci_app_stop`, `cci_app_delete`.

**AEC2** — `aec2_cluster_list`, `aec2_cluster_describe`, `aec2_workerspec_list`.

**AFS** — `afs_volume_list`, `afs_ls`, `afs_quota_list`, `afs_quota_create`,
`afs_quota_update`, `afs_quota_delete`, `afs_acl_list`, `afs_acl_create`.

**CCR** — `ccr_image_list`, `ccr_namespace_list`, `ccr_namespace_get`,
`ccr_build_create`, `ccr_build_list`, `ccr_build_get`, `ccr_build_log`,
`ccr_label_list`, `ccr_label_get`, `ccr_label_update`.

**Escape hatch** — `sco_raw` (argv array, no shell, read-only by default).

Every tool returns human-readable `content` plus `structuredContent`
(`argv`, `exitCode`, `stdout`, `stderr`, parsed `json` when applicable).

### 2.4 Safety model

- `destructive: true` tools require `confirm: true`; without it the tool returns a
  `CONFIRM_REQUIRED` error containing the exact argv that *would* run.
- `SCO_READ_ONLY=1` rejects destructive tools before argv construction.
- `sco_raw` rejects commands whose first tokens are in a deny-list
  (`delete`, `rm`, `stop`, `unset`, ...) unless `confirm: true`.
- Timeouts and output caps prevent runaway CLI calls from stalling the MCP host.

### 2.5 Tests

- Unit: arg builder, config resolution, JSON extraction, truncation, guards.
- Integration: real `createServer()` with an injected fake runner — list tools,
  assert schemas, call read and write tools, assert exact argv and errors.
- The fake CLI (`test/helpers/fake-sco.mjs`) covers exit codes, JSON, garbage output
  and slow commands.

## 3. Delivery order (one commit per step)

1. `chore: scaffold` — package.json, tsconfig, gitignore, plan.
2. `feat(cli): argument builder` + tests.
3. `feat(cli): process runner` + tests.
4. `feat: configuration resolution` + tests.
5. `feat: tool registry and server bootstrap` + diagnostic tools + tests.
6. `feat(acp): job tools` + tests.
7. `feat(cci): app tools` + tests.
8. `feat(aec2,afs): cluster and storage tools` + tests.
9. `feat(ccr): image tools` + tests.
10. `feat(raw): guarded escape hatch` + tests.
11. `docs: usage and tool reference`.
