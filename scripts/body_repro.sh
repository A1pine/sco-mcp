#!/bin/bash
# mode-pd reproduction on SCO, one container, all inputs staged on AFS.
#
# Image: lepton-trainingjob llama-factory v0.1.6 (torch 2.3.0a0, CUDA 12.4,
# flash-attn 2.4.2; transformers/datasets upgraded offline from /data/wheelhouse).
#
#   calibration : OpenWebText parquet shards already on AFS (/data/owt_parquet)
#   prune       : MoNE expert pruning, fusion ranking, OLMoE-1B-7B-0125
#   eval        : lm-eval, 7 zero-shot tasks, base vs pruned
#
# The pruned model is written to container-local disk first and only then copied
# to AFS, because multi-GB safetensors writes intermittently fail on AFS with
# `IoError(NotFound)`.

B=/data/work/modepd
JOB=${JOB:-repro}
LOG=$B/$JOB.log
MARK=$B/mark-$JOB
W=/data/wheelhouse
mkdir -p "$B" "$MARK"

export PYTHONUNBUFFERED=1
export HF_ENDPOINT=${HF_ENDPOINT:-https://hf-mirror.com}
export HF_HOME=/data/hf
export HF_HUB_DISABLE_XET=1
export HF_HUB_ETAG_TIMEOUT=60
# Everything this run needs (model, calibration shards, eval datasets, wheels) is
# already on AFS. Offline mode avoids multi-minute hub lookups and hf-mirror 5xx.
export HF_HUB_OFFLINE=1
export HF_DATASETS_OFFLINE=1
export TRANSFORMERS_OFFLINE=1
export TOKENIZERS_PARALLELISM=false
export WANDB_MODE=offline
export MODEPD_ATTN=${MODEPD_ATTN:-flash_attention_2}
export PYTHONPATH=/data/work/mode-pd:${PYTHONPATH:-}

emit() {
  tmp="${MARK}.tmp"
  rm -rf "$tmp" 2>/dev/null
  mkdir -p "$tmp"
  touch "$tmp/000_${1}_$(date +%s)"
  tail -c 150000 "$LOG" 2>/dev/null | base64 | tr "/+" "_-" | fold -w 100 \
    | awk '{printf "%05d %s\n", NR, $0}' | while read -r n l; do touch "$tmp/${n}_${l}"; done
  touch "$tmp/999_end"
  rm -rf "$MARK" 2>/dev/null
  mv "$tmp" "$MARK"
}
( while true; do sleep 120; emit HEARTBEAT; done ) &
HB=$!
trap 'kill "$HB" 2>/dev/null; sleep 1; emit FAIL' EXIT

exec >>"$LOG" 2>&1
echo "=== $JOB start $(date -u) host=$(hostname)"

# ---------------------------------------------------------------- environment
python3 -V
nvidia-smi -L | head -2
python3 -c "import torch;print('torch',torch.__version__,'cuda',torch.cuda.is_available())"

echo "--- upgrade transformers/datasets offline"
if ! python3 -c "import transformers.modeling_rope_utils" 2>/dev/null; then
  python3 -m pip install --no-input --no-index --find-links "$W" \
    "transformers==4.48.2" "tokenizers==0.21.4" "huggingface_hub==0.27.1" \
    "datasets==3.3.2" "pyarrow" "fsspec==2024.9.0" || echo TF_UPGRADE_FAIL
fi
python3 -c "import transformers,datasets;print('tf',transformers.__version__,'ds',datasets.__version__)" || echo TF_IMPORT_FAIL
emit ENV_READY

ensure() {
  for round in $(seq 1 15); do
    err=$(python3 -c "$1" 2>&1 | tail -1)
    case "$err" in
      "") return 0 ;;
      *"No module named"*)
        mod=$(echo "$err" | sed -E "s/.*No module named '?([A-Za-z0-9_.]+)'?.*/\1/" | cut -d. -f1)
        echo "need $mod; installing"
        python3 -m pip install --no-input --no-index --find-links "$W" --no-deps "$mod" 2>&1 | tail -1 \
          || python3 -m pip install --no-input -q "$mod" 2>&1 | tail -1
        ;;
      *) echo "ensure($1): $err"; return 0 ;;
    esac
  done
  return 1
}

echo "--- runtime libs"
ensure "import zstandard, tiktoken, scipy, regex; print('')" || echo RUNTIME_LIBS_FAIL
emit RUNTIME_READY
echo "--- lm_eval"
ensure "from lm_eval.models.huggingface import HFLM; print('')" || echo LMEVAL_FAIL
emit LMEVAL_READY

# ------------------------------------------------------------------- patches
echo "--- patch mode-pd"
python3 - <<'PATCH_EOF' || echo PATCH_FAIL
"""Idempotent compatibility patches for the mode-pd checkout on /data."""
import pathlib

guard_anchor = """            inp = _input[0]
            inp = inp.view(-1, inp.shape[-1])
            token_size = out.shape[0]

            # retrieve stats"""
guard_new = """            inp = _input[0]
            inp = inp.view(-1, inp.shape[-1])
            token_size = out.shape[0]

            # An expert can receive no tokens in a batch; the moving averages
            # below would then divide by zero. No tokens means no evidence, so
            # skipping the update is the correct no-op.
            if token_size == 0:
                return

            # retrieve stats"""

p = pathlib.Path("/data/work/mode-pd/modepd/pruning/expert_prune.py")
s = p.read_text()
if "if token_size == 0:" in s:
    print("expert_prune.py: already patched")
elif guard_anchor in s:
    p.write_text(s.replace(guard_anchor, guard_new, 1))
    print("expert_prune.py: zero-token guard added")
else:
    print("expert_prune.py: ANCHOR NOT FOUND")

p = pathlib.Path("/data/work/mode-pd/modepd/eval.py")
s = p.read_text()
if "_filtered_simple_evaluate" in s:
    print("eval.py: already patched")
elif "results = lm_eval.simple_evaluate(" in s:
    helper = '''
def _filtered_simple_evaluate(**kwargs):
    """Call lm_eval.simple_evaluate with only the kwargs this version accepts."""
    import inspect
    accepted = set(inspect.signature(lm_eval.simple_evaluate).parameters)
    dropped = sorted(set(kwargs) - accepted)
    if dropped:
        logging.info("lm_eval.simple_evaluate does not accept %s; dropping", dropped)
    return lm_eval.simple_evaluate(**{k: v for k, v in kwargs.items() if k in accepted})

'''
    s = s.replace("results = lm_eval.simple_evaluate(", "results = _filtered_simple_evaluate(", 1)
    s = s.replace("class Analyser:", helper + "class Analyser:", 1)
    p.write_text(s)
    print("eval.py: filtered simple_evaluate added")
else:
    print("eval.py: ANCHOR NOT FOUND")
PATCH_EOF
emit PATCHED

# --------------------------------------------------------------- calibration
echo "--- calibration shards"
mkdir -p /data/data/owt-pq
python3 - <<'EOF'
import glob, os
src = sorted(glob.glob("/data/owt_parquet/parquet/plain_text/train-*.parquet"))[:4]
dst = "/data/data/owt-pq"
for f in src:
    link = os.path.join(dst, os.path.basename(f))
    if not os.path.lexists(link):
        os.symlink(f, link)
print("linked", len(src), "shards")
import pyarrow.parquet as pq
t = pq.read_table(src[0], columns=["text"]).slice(0, 1)
print("sample:", t.column("text")[0].as_py()[:90].replace("\n", " "))
EOF
emit CALIB_READY

# ------------------------------------------------------------------- pruning
cd /data/work/mode-pd || exit 10
MODEL=OLMoE-1B-7B-0125
STEPS=${STEPS:-100}
OUT=/data/work/modepd/exp
mkdir -p "$OUT"

for N in ${KEEP:-48}; do
  SAVE="$OUT/${MODEL}-mone-${N}-owt-${STEPS}"
  if [ -f "$SAVE/config.json" ]; then echo "SKIP_EXISTS $SAVE"; continue; fi

  LOCAL=/tmp/pruned-$N
  rm -rf "$LOCAL"
  echo "=== prune keep=$N steps=$STEPS -> $LOCAL (then AFS) $(date -u)"
  python3 modepd/prune.py \
    --model_name_or_path /data/models/$MODEL \
    --dataset_name_or_path /data/data/owt-pq --data_type parquet --streaming_dataset \
    --expert_prune --preserve_n_experts "$N" --expert_ranking_scope layer \
    --expert_prune_metric mone --mone_ranking_metric fusion \
    --compressed_model_save_path "$LOCAL" \
    --max_steps "$STEPS"
  rc=$?
  echo "prune rc=$rc $(date -u)"
  du -sh "$LOCAL" 2>/dev/null
  ls "$LOCAL" 2>/dev/null | head -8

  if [ "$rc" -eq 0 ] && [ -f "$LOCAL/config.json" ]; then
    python3 - "$LOCAL/config.json" <<'EOF' 2>/dev/null || true
import json, sys
c = json.load(open(sys.argv[1]))
print("pruned:", {k: c.get(k) for k in
      ("num_experts", "num_experts_per_tok", "num_hidden_layers", "model_type")})
approx = c.get("approximate_experts") or {}
print("pruned-away experts, first layers:",
      {k: len(v) for k, v in list(approx.items())[:4]})
EOF
    # AFS rejects chown and occasionally drops large writes, so copy plainly and
    # verify every file landed with the right size.
    for attempt in 1 2 3; do
      mkdir -p "$SAVE"
      cp -f "$LOCAL"/* "$SAVE"/ && echo "copied to AFS"
      ok=1
      for f in "$LOCAL"/*; do
        b=$(basename "$f")
        [ "$(stat -c%s "$f" 2>/dev/null || echo 0)" = "$(stat -c%s "$SAVE/$b" 2>/dev/null || echo -1)" ] || ok=0
      done
      [ "$ok" = "1" ] && { echo "AFS copy verified"; break; }
      echo "AFS copy mismatch, retry $attempt"
      sleep 10
    done
    du -sh "$SAVE" 2>/dev/null
  fi
  emit PRUNE_DONE
done

# ---------------------------------------------------------------- evaluation
echo "=== eval $(date -u)"
out=/data/work/modepd/eval-out
mkdir -p "$out"
export HF_ALLOW_CODE_EVAL=1

# Prefetch task data through lm_eval itself so the real runs do not race hf-mirror.
echo "--- task datasets (pre-downloaded by /data/work/modepd/stage_datasets.log run)"
python3 - <<'EOF_TASKS'
import glob, json, os
root = "/data/hf/datasets"
want = ["ai2_arc", "boolq", "openbookqa", "piqa", "winogrande", "glue"]
for name in sorted(os.listdir(root)):
    low = name.lower()
    if any(w.replace("-", "_") in low.replace("-", "_") for w in want):
        cfgs = glob.glob(os.path.join(root, name, "*", "*", "dataset_info.json"))
        print("cached", name, "configs:", len(cfgs))
EOF_TASKS
export HF_DATASETS_OFFLINE=0
emit PREFETCH_DONE

run_eval() {
  model="$1"
  tag="$2"
  [ -f "$out/$tag-winogrande.json" ] && { echo "SKIP_EXISTS $tag"; return 0; }
  for attempt in 1 2 3; do
    echo "--- eval $tag attempt $attempt ($model) $(date -u)"
    python3 modepd/eval.py \
      --hf_model "$model" --trust_remote_code \
      --tasks ai2_arc boolq copa openbookqa piqa rte winogrande \
      --num_fewshots 0 0 0 0 0 0 0 \
      --batch_size "${EVAL_BS:-8}" --limit "${EVAL_LIMIT:-200}" \
      --output_dir "$out"
    rc=$?
    echo "eval rc=$rc $tag"
    [ "$rc" -eq 0 ] && break
    sleep 20
  done
  emit EVAL_DONE
}
run_eval /data/models/$MODEL olmoe-base
for N in ${KEEP:-48}; do
  run_eval "$OUT/${MODEL}-mone-${N}-owt-${STEPS}" "olmoe-mone-$N"
done

echo "--- summary"
python3 - <<'EOF'
import glob, json, os
for f in sorted(glob.glob("/data/work/modepd/eval-out/*.json")):
    d = json.load(open(f))
    for task, r in d.get("results", {}).items():
        acc = {k: v for k, v in r.items() if "acc" in k.lower() or k == "exact_match"}
        print(os.path.basename(f), task, acc)
EOF

echo "=== $JOB done $(date -u)"
kill "$HB" 2>/dev/null
sleep 1
trap - EXIT
emit DONE
sleep 900
