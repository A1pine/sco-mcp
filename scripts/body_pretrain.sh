#!/bin/bash
# Stage 3: continued pretraining of the MoNE-pruned model (the paper's recovery
# step, cf. scripts/pretrain_mone.sh upstream), then re-evaluate.
#
#   calibration / eval data  : AFS (OpenWebText parquet, cached eval tasks)
#   checkpoints              : container-local disk, final model copied to AFS
#
# Run with GPU=1 on n6ls.iu.i40.1.8c128g (sco-run.sh defaults).

B=/data/work/modepd
JOB=${JOB:-pretrain}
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
export WANDB_MODE=offline
export MODEPD_ATTN=${MODEPD_ATTN:-flash_attention_2}
export PYTHONPATH=/data/work/mode-pd:${PYTHONPATH:-}

emit() {
  tmp="${MARK}.tmp"; rm -rf "$tmp" 2>/dev/null; mkdir -p "$tmp"
  touch "$tmp/000_${1}_$(date +%s)"
  tail -c 150000 "$LOG" 2>/dev/null | base64 | tr "/+" "_-" | fold -w 100 \
    | awk '{printf "%05d %s\n", NR, $0}' | while read -r n l; do touch "$tmp/${n}_${l}"; done
  touch "$tmp/999_end"; rm -rf "$MARK" 2>/dev/null; mv "$tmp" "$MARK"
}
( while true; do sleep 120; emit HEARTBEAT; done ) &
HB=$!
trap 'kill "$HB" 2>/dev/null; sleep 1; emit FAIL' EXIT

exec >>"$LOG" 2>&1
echo "=== $JOB start $(date -u) host=$(hostname)"

python3 -V
nvidia-smi -L | head -2
python3 -c "import torch;print('torch',torch.__version__,'cuda',torch.cuda.is_available())"

echo "--- offline runtime"
if ! python3 -c "import transformers.modeling_rope_utils" 2>/dev/null; then
  python3 -m pip install --no-input --no-index --find-links "$W" \
    "transformers==4.48.2" "tokenizers==0.21.4" "huggingface_hub==0.27.1" \
    "datasets==3.3.2" "pyarrow" "fsspec==2024.9.0" || echo TF_UPGRADE_FAIL
fi
python3 -c "import zstandard, tiktoken, scipy" 2>/dev/null || \
  python3 -m pip install --no-input --no-index --find-links "$W" --no-deps zstandard tiktoken scipy
emit ENV_READY

cd /data/work/mode-pd || exit 10
SRC=/data/work/modepd/exp/OLMoE-1B-7B-0125-mone-48-owt-100
[ -f "$SRC/config.json" ] || { echo "MISSING_PRUNED_MODEL $SRC"; exit 20; }

STEPS=${PT_STEPS:-8}
GLOBAL_TOKENS=${GLOBAL_TOKENS:-524288}   # ~0.5M tokens/step; upstream uses 4M (pretrain_mone.sh)
BLOCK=4096
DP=1
GRAD_ACC=$(( GLOBAL_TOKENS / BLOCK / DP ))
echo "--- validation set smoke test"
python3 - <<'EOF_VAL'
from datasets import load_dataset
try:
    d = load_dataset("/data/data/owt-val-pq", split="validation")
    print("val ok", len(d), d.column_names)
except Exception as e:
    print("DIRECT_LOAD_FAIL", type(e).__name__, str(e)[:200])
    d = load_dataset("parquet", data_dir="/data/data/owt-val-pq", split="validation")
    print("val ok via data_dir", len(d))
EOF_VAL

echo "--- continued pretraining: steps=$STEPS grad_accum=$GRAD_ACC"
python3 modepd/train.py \
  --model_name_or_path "$SRC" \
  --validation_dataset_name_or_path /data/data/owt-val-pq \
  --validation_dataset_config_name default \
  --dataset_name_or_path /data/data/owt-pq --streaming_dataset \
  --per_device_train_batch_size 1 --max_train_steps "$STEPS" \
  --num_warmup_steps $(( STEPS / 10 )) --gradient_accumulation_steps "$GRAD_ACC" \
  --lr_scheduler_type cosine_with_min_lr --learning_rate 5e-5 --min_lr 5e-6 \
  --block_size "$BLOCK" --evaluate_every 50 \
  --output_dir /tmp/mone-pt
echo "pretrain rc=$? $(date -u)"
emit PRETRAIN_DONE

if [ -f /tmp/mone-pt/config.json ]; then
  DST=/data/work/modepd/exp/OLMoE-1B-7B-0125-mone-48-owt-100-pt$STEPS
  mkdir -p "$DST"
  for attempt in 1 2 3; do
    cp -f /tmp/mone-pt/* "$DST"/ 2>/dev/null
    [ -f "$DST/config.json" ] && { echo "copied to $DST"; break; }
    sleep 10
  done
  du -sh "$DST" 2>/dev/null
  emit PT_SAVED
fi

echo "=== $JOB done $(date -u)"
kill "$HB" 2>/dev/null; sleep 1; trap - EXIT
emit DONE
sleep 600
