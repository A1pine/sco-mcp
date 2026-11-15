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
| `SCO_ALLOW_RAW` | enable `sco_raw` | `false` |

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
  (`SCO_NOT_FOUND`, `SCO_TIMEOUT`, `SCO_EXIT`, `SCO_JSON`, `SCO_INVALID_ARGS`,
  `SCO_READ_ONLY`, `SCO_CONFIRM_REQUIRED`, `SCO_OUTPUT_LIMIT`).

### 2.3 Tool catalogue

**Diagnostics** — `sco_version`, `sco_doctor` (binary, version, config, profiles),
`sco_config_list`, `sco_config_get`, `sco_config_profiles_list`,
`sco_config_profiles_describe`.

All tools are prefixed `sco_` so a host can namespace them unambiguously.

**Diagnostics (6)** — `sco_version`, `sco_doctor` (binary, version, config,
profiles), `sco_config_list`, `sco_config_get`,
`sco_config_profiles_list`, `sco_config_profiles_describe`.

**ACP jobs (9)** — `sco_acp_job_create`, `sco_acp_job_list`,
`sco_acp_job_describe`, `sco_acp_job_workers`, `sco_acp_job_logs`,
`sco_acp_job_copy`, `sco_acp_job_stop`, `sco_acp_job_start`,
`sco_acp_job_delete`.

`acp_job_exec` is intentionally absent: it allocates a TTY and forwards an
interactive shell, which an MCP tool call cannot own. Use `sco_cci_app_create`
for a long-lived debugging container instead.

**CCI apps (7)** — `sco_cci_app_create`, `sco_cci_app_list`,
`sco_cci_app_describe`, `sco_cci_app_update`, `sco_cci_app_start`,
`sco_cci_app_stop`, `sco_cci_app_delete`. Create accepts either a path to an
existing config (`configPath`) or a structured `spec` that is rendered to a
temporary YAML file and removed afterwards.

**AEC2 (3)** — `sco_aec2_cluster_list`, `sco_aec2_cluster_describe`,
`sco_aec2_workerspec_list`. Deliberately read-only: adding nodes and creating
clusters stay in the console.

**AFS (8)** — `sco_afs_volume_list`, `sco_afs_volume_ls`,
`sco_afs_dir_quota_list`, `sco_afs_dir_quota_create`,
`sco_afs_dir_quota_update`, `sco_afs_dir_quota_delete`,
`sco_afs_dir_acl_list`, `sco_afs_dir_acl_create`.

**CCR (10)** — `sco_ccr_image_list`, `sco_ccr_namespace_list`,
`sco_ccr_namespace_get`, `sco_ccr_build_create`, `sco_ccr_build_list`,
`sco_ccr_build_get`, `sco_ccr_build_log`, `sco_ccr_label_list`,
`sco_ccr_label_get`, `sco_ccr_label_update`.

**Escape hatch (1, opt-in)** — `sco_raw`, registered only when
`SCO_ALLOW_RAW=1`. Takes an argv array, never a shell string, and classifies
the verbs in it. `--follow` is refused because it would block until timeout.

Every tool returns human-readable `content` plus `structuredContent`
(`argv`, `exitCode`, `stdout`, `stderr`, parsed `json` when applicable).

### 2.4 Safety model

- `destructive: true` tools require `confirm: true`; without it the tool returns a
  `SCO_CONFIRM_REQUIRED` error containing the exact argv that *would* run.
- `SCO_READ_ONLY=1` rejects destructive tools before argv construction.
- `sco_raw` classifies argv by verb words: any of `create`, `delete`, `update`,
  `start`, `stop`, `copy`, `exec`, `activate`, `rename`, node operations, etc.
  makes the call mutating, which then requires `confirm: true` and is refused
  under `SCO_READ_ONLY=1`. Classification is conservative on purpose — a false
  positive only costs a confirmation.
- `--follow` is rejected in `sco_raw`; it would block until the timeout.
- Timeouts and output caps prevent runaway CLI calls from stalling the MCP host.

### 2.5 Tests

- Unit: arg builder, config resolution, JSON extraction, truncation, guards.
- Integration: real `createServer()` with an injected fake runner — list tools,
  assert schemas, call read and write tools, assert exact argv and errors.
- The fake CLI (`test/helpers/fake-sco.mjs`) covers exit codes, JSON, garbage output,
  slow commands and large output.
- End-to-end (`test/e2e.test.ts`): a real `StdioClientTransport` spawns
  `dist/src/index.js`, which spawns the fake binary, proving argv survives the
  whole pipe — plus a missing-binary case that must surface `SCO_NOT_FOUND`.

## 3. Delivery order (one commit per step)

Each step below is one commit; steps that grew were split further so every
commit stays reviewable on its own.

- [x] `chore: scaffold` — package.json, tsconfig, gitignore, plan.
- [x] `feat(cli): argument builder` + tests.
- [x] `feat(cli): process runner` + tests.
- [x] `feat: configuration resolution` + tests.
- [x] `feat: tool registry and server bootstrap` + diagnostic tools + tests.
- [x] `feat(acp): job tools` + tests.
- [x] `feat(cli): deterministic YAML emitter` + tests.
- [x] `feat(tools): CCI app config builder` + tests.
- [x] `feat(tools): CCI app lifecycle` + tests.
- [x] `feat(tools): read-only AEC2 cluster tools` + tests.
- [x] `feat(tools): AFS volume, quota and ACL tools` + tests.
- [x] `feat(tools): CCR image, namespace, build and label tools` + tests.
- [x] `fix(config): keep the raw escape hatch off by default`.
- [x] `feat(tools): guarded sco_raw escape hatch` + tests.
- [x] `test(e2e): stdio round-trip with a fake CLI`.
- [ ] `docs: usage and tool reference` — README.
11. `docs: usage and tool reference`.
