# Reproducing mode-pd (MoNE) on SCO

Reproduction of [MoNE](https://huggingface.co/MoNE-Pruning) expert pruning from
`../mode-pd`, executed inside SCO on CCI compute with AFS storage.

## Result

OLMoE-1B-7B-0125 · MoNE expert pruning · 48 of 64 experts kept per layer
(`expert_prune_metric=mone`, `mone_ranking_metric=fusion`, `expert_ranking_scope=layer`,
100 calibration steps) · then the paper's recovery step (continued pretraining) ·
zero-shot lm-eval.

| Task | metric | base | MoNE-48 | MoNE-48 + recovery |
| --- | --- | --- | --- | --- |
| arc_challenge | acc_norm | 0.455 | 0.335 | 0.320 |
| arc_easy | acc_norm | 0.750 | 0.490 | 0.535 |
| boolq | acc | 0.700 | 0.715 | **0.730** |
| copa | acc | 0.860 | **0.870** | 0.850 |
| openbookqa | acc_norm | 0.490 | 0.420 | 0.430 |
| piqa | acc | 0.770 | 0.720 | 0.740 |
| rte | acc | 0.735 | 0.575 | 0.620 |
| winogrande | acc | 0.730 | 0.675 | 0.670 |
| **mean** | | **0.666** | **0.579** | **0.594** |

Full per-metric numbers, including the plain `acc` columns: `results/results.csv`,
taken verbatim from `results/raw-20261201-0859.txt`.

Recovery checkpoint validation perplexity on held-out OpenWebText: **10.50**
(eval_loss 2.351) after 8 optimization steps (~1M tokens).

### What this is and is not

This is a **pipeline reproduction**. Every stage of mode-pd runs and produces a
usable artifact: hook-based metric collection over calibration batches, MoNE
fusion ranking, expert surgery (`approximate_experts`: 256 of 1024 experts
replaced, 16 per layer, 48 kept), DeepSpeed continued pretraining, and lm-eval.

It is **not** a faithful reproduction of the paper's numbers:

- Calibration is 100 batches of OpenWebText at block size 4096 — OpenWebText is
  what was already cached on the volume. The paper calibrates on Zyda-2 / C4 with
  ~1000 documents.
- Evaluation is `--limit 200` examples per task, so each accuracy carries roughly
  ±0.03 standard error. Differences under 0.05 in the table are not meaningful.
- Recovery is 8 optimization steps of 0.5M tokens. Upstream
  (`scripts/pretrain_mone.sh`) uses 4M tokens/step for 512 steps; at the measured
  83 s per 0.5M-token step that is ~5 days on one H100. The recovery stage here
  validates the code path, not the paper's quality claim — which is also why it
  does not recover the pruning loss.

The one number worth reading positively: pruning to 48/64 experts costs ~8.7 mean
points, of which the 8-step recovery step wins back ~1.5 (rte +0.045, piqa
+0.02, arc_easy +0.045, boolq +0.015), and the per-task pattern — copa/boolq
flat, arc and rte hurt — matches what MoNE-style pruning reports. The pruned
model loads in 5 s and is 10.6 GB versus 34.3 GB for the on-disk base repo.

## Artifacts on AFS

`/data` is the AFS volume named by `SCO_VOLUME_ID`, mounted with `SCO_SUBDIR`.

| Path | Contents |
| --- | --- |
| `/data/models/OLMoE-1B-7B-0125` | base model, 6 shards (34.3 GB with hf cache) |
| `/data/data/owt-pq` | calibration shards (symlinks into `/data/owt_parquet`) |
| `/data/data/owt-val-pq` | held-out validation parquet (OWT shard 5) |
| `/data/work/mode-pd` | patched mode-pd checkout |
| `/data/work/modepd/exp/OLMoE-1B-7B-0125-mone-48-owt-100` | pruned model, 10.6 GB |
| `/data/work/modepd/exp/…-mone-48-owt-100-pt8` | recovery checkpoint, 10.6 GB + `perplexity.json` |
| `/data/work/modepd/eval-out` | 21 lm-eval JSONs (3 models × 7 tasks) |
| `/data/wheelhouse` | 68 offline wheels (transformers / datasets / lm_eval chain) |

## Running it

```bash
# stage 1+2: prune, then evaluate base vs pruned (~50 min, 1×H100)
scripts/sco-run.sh modepd-r7 scripts/body_repro.sh

# stage 3: continued pretraining of the pruned model (~15 min)
scripts/sco-run.sh modepd-pt4 scripts/body_pretrain.sh

# stage 4: evaluate the recovery checkpoint
MODEL=/data/work/modepd/exp/OLMoE-1B-7B-0125-mone-48-owt-100-pt8 \
  scripts/sco-run.sh modepd-ev2 scripts/body_eval_one.sh
```

Before any of these, export the site-specific values — nothing about the
workspace, cluster, volume or image is stored in this repository:

```bash
. scripts/sco-env.sh      # or export the variables yourself
# SCO_WORKSPACE  SCO_AEC2  SCO_VOLUME_ID  SCO_SUBDIR  SCO_ZONE  SCO_IMAGE
```

Helpers: `sco-log.sh` decodes the AFS marker logs; `afs-exec.sh` runs a shell
snippet in a throwaway container; `sco-run.sh` creates or replaces the CCI app;
`mcp-call.mjs` drives `sco-mcp` over stdio so a rebuilt server is picked up
without restarting the MCP host.

## Environment findings

- **ACP jobs on the main compute cluster were unusable here**: jobs sat in
  `STARTING` for 15–30 min, then failed with no retrievable pod logs (`the
  specified pod … was not found`). CCI apps on the debug cluster start in
  60–120 s and run reliably, so all work runs as CCI apps.
- **Image choice matters.** The generic `pytorch2.1.2` CCI image ships
  transformers 4.36 (too old: `transformers.modeling_rope_utils` is missing) and
  a pip that drags in a CUDA 13 torch. A llama-factory based training image ships
  torch 2.3.0a0 + flash-attn 2.4.2 + tiktoken + scipy and only needs
  transformers/datasets upgraded from the wheelhouse (`SCO_IMAGE`).
- **The AFS user quota was full** and `sco afs dir-quota update` returns
  `Internal Error` for every change, including a no-op, so space had to be freed
  by deleting a re-downloadable raw dataset cache.
- **AFS write reliability**: multi-GB safetensors writes intermittently fail with
  `IoError(NotFound)`; checkpoints are therefore written to container disk and
  copied with per-file size verification. `rsync -a` fails on AFS (`chown`
  rejected).
- **`hf-mirror` returns intermittent 503/429**; the model and eval datasets are
  pre-staged so real runs use `HF_HUB_OFFLINE=1` / `HF_DATASETS_OFFLINE=1`.
- **ACP/CCI log endpoints truncate long jobs**, so every script mirrors its log
  into AFS marker filenames (`mark-<job>/NNNNN_<base64 chunk>`).
- CCI deletes are asynchronous: recreating an app name immediately returns
  `409 AlreadyExists`, so `sco-cci-run.sh` retries with backoff.

## Patches applied to mode-pd (idempotent, inside `body_repro.sh`)

1. `utils.py` — attention backend selectable via `MODEPD_ATTN`
   (default `flash_attention_2`), instead of hardcoding it.
2. `expert_prune.py` — **upstream bug**: with `mone_ranking_metric=fusion`, an
   expert that receives zero tokens in a batch makes the hook evaluate
   `baseline_out *= 0/(0+0)` → `ZeroDivisionError`. Early return is the correct
   no-op.
3. `eval.py` — `lm_eval.simple_evaluate(confirm_run_unsafe_code=…)` is rejected
   by lm_eval 0.4.7; kwargs are filtered by the installed signature.
4. `train.py` — validation defaults to `Salesforce/wikitext`, which is not
   cached; overridden with the held-out OpenWebText parquet set.

## sco-mcp fixes made along the way

| Symptom | Cause | Fix |
| --- | --- | --- |
| `unknown shorthand flag: 'o' in -o=json` | `cci apps list` has no `-o` flag | dropped the flag; tool returns the table |
| `invalid subdir path "//<subdir>"` | storage mount rendered `VOL:SUBDIR:PATH` | renders `VOL/SUBDIR:PATH`, leading `/` stripped |
| `--env=A:1` rejected | env pairs joined with `:` | joined with `=` |
| `sco_cci_app_delete` needs `appNames` | — | documented/used as an array |

## Cost

~50 min for prune + 2×7-task eval, ~15 min for 8 continued-pretraining steps,
~20 min for the third eval sweep — all on one H100 80GB CCI app.
