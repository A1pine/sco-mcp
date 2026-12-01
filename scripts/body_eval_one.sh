#!/bin/bash
# Evaluate a model on the 7 zero-shot tasks, offline, with the runtime libs and
# mode-pd patches that the main pipeline installs.
#
#   MODEL=<path> scripts/sco-run.sh modepd-evN scripts/body_eval_one.sh
#
# Defaults to the recovery checkpoint produced by scripts/body_pretrain.sh.
B=/data/work/modepd
JOB=${JOB:-eval-extra}
LOG=$B/$JOB.log
MARK=$B/mark-$JOB
W=/data/wheelhouse
mkdir -p "$B" "$MARK"

export PYTHONUNBUFFERED=1
export HF_ENDPOINT=${HF_ENDPOINT:-https://hf-mirror.com}
export HF_HOME=/data/hf
export HF_HUB_DISABLE_XET=1
export HF_HUB_OFFLINE=1
export HF_DATASETS_OFFLINE=1
export TRANSFORMERS_OFFLINE=1
export TOKENIZERS_PARALLELISM=false
export HF_ALLOW_CODE_EVAL=1
export WANDB_MODE=offline
export MODEPD_ATTN=${MODEPD_ATTN:-flash_attention_2}
export PYTHONPATH=/data/work/mode-pd:${PYTHONPATH:-}

emit() {
  tmp="${MARK}.tmp"; rm -rf "$tmp" 2>/dev/null; mkdir -p "$tmp"
  touch "$tmp/000_${1}_$(date +%s)"
  tail -c 100000 "$LOG" 2>/dev/null | base64 | tr "/+" "_-" | fold -w 100 \
    | awk '{printf "%05d %s\n", NR, $0}' | while read -r n l; do touch "$tmp/${n}_${l}"; done
  touch "$tmp/999_end"; rm -rf "$MARK" 2>/dev/null; mv "$tmp" "$MARK"
}
( while true; do sleep 120; emit HEARTBEAT; done ) &
HB=$!
trap 'kill "$HB" 2>/dev/null; sleep 1; emit FAIL' EXIT

exec >>"$LOG" 2>&1
echo "=== $JOB start $(date -u) host=$(hostname)"

if ! python3 -c "import transformers.modeling_rope_utils" 2>/dev/null; then
  python3 -m pip install --no-input --no-index --find-links "$W" \
    "transformers==4.48.2" "tokenizers==0.21.4" "huggingface_hub==0.27.1" \
    "datasets==3.3.2" "pyarrow" "fsspec==2024.9.0" || echo TF_UPGRADE_FAIL
fi
for round in $(seq 1 15); do
  err=$(python3 -c "from lm_eval.models.huggingface import HFLM; print('')" 2>&1 | tail -1)
  case "$err" in
    "") break ;;
    *"No module named"*)
      mod=$(echo "$err" | sed -E "s/.*No module named '?([A-Za-z0-9_.]+)'?.*/\1/" | cut -d. -f1)
      python3 -m pip install --no-input --no-index --find-links "$W" --no-deps "$mod" 2>&1 | tail -1 \
        || python3 -m pip install --no-input -q "$mod" 2>&1 | tail -1
      ;;
    *) echo "lm_eval: $err"; break ;;
  esac
done
for lib in zstandard tiktoken scipy regex; do
  python3 -c "import $lib" 2>/dev/null || \
    python3 -m pip install --no-input --no-index --find-links "$W" --no-deps "$lib" 2>&1 | tail -1
done
python3 -c "import zstandard, tiktoken, scipy; print('runtime libs ok')"
emit ENV_READY

# The eval script drops lm_eval kwargs the installed version rejects.
python3 - <<'PATCH_EOF' || echo EVAL_PATCH_FAIL
import pathlib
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

cd /data/work/mode-pd || exit 10
out=/data/work/modepd/eval-out
mkdir -p "$out"
MODEL=${MODEL:-/data/work/modepd/exp/OLMoE-1B-7B-0125-mone-48-owt-100-pt8}

[ -f "$MODEL/config.json" ] || { echo "MISSING_MODEL $MODEL"; exit 20; }
echo "--- eval $MODEL $(date -u)"
python3 modepd/eval.py \
  --hf_model "$MODEL" --trust_remote_code \
  --tasks ai2_arc boolq copa openbookqa piqa rte winogrande \
  --num_fewshots 0 0 0 0 0 0 0 \
  --batch_size "${EVAL_BS:-8}" --limit "${EVAL_LIMIT:-200}" \
  --output_dir "$out"
echo "eval rc=$? $MODEL"
emit EVAL_DONE

echo "--- results"
python3 - <<'EOF'
import glob, json, os
for f in sorted(glob.glob("/data/work/modepd/eval-out/*.json")):
    d = json.load(open(f))
    for task, r in d.get("results", {}).items():
        acc = {k: v for k, v in r.items() if k in ("acc,none", "acc_norm,none")}
        print(os.path.basename(f), task, acc)
EOF

echo "=== $JOB done $(date -u)"
kill "$HB" 2>/dev/null
sleep 1
trap - EXIT
emit DONE
sleep 600
