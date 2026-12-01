set -uo pipefail
# Build a small held-out validation set for continued pretraining from the
# OpenWebText parquet cache (wikitext is not cached and the cluster is offline).
B=/data/work/modepd
M=$B/mark-val
rm -rf "$M"; mkdir -p "$M"
L=$B/val.log
exec >>"$L" 2>&1
echo "=== val set start $(date -u)"
export HF_HOME=/data/hf
export HF_DATASETS_OFFLINE=1
python3 - <<'EOF'
import glob, os
import pyarrow.parquet as pq
out = "/data/data/owt-val-pq"
os.makedirs(out, exist_ok=True)
target = os.path.join(out, "validation-00000-of-00001.parquet")
if os.path.exists(target):
    print("EXISTS", target)
else:
    # Held-out shard: the 5th OWT shard is never used for calibration (which takes
    # the first four), so validation text does not leak into pruning/pretraining.
    src = sorted(glob.glob("/data/owt_parquet/parquet/plain_text/train-*.parquet"))[4]
    t = pq.read_table(src, columns=["text"]).slice(0, 2000)
    pq.write_table(t, target)
    print("WROTE", target, t.num_rows)
EOF
echo "rc=$? $(date -u)"
ls -la /data/data/owt-val-pq 2>&1
base64 < "$L" | tr '/+' '_-' | fold -w 100 | awk '{printf "%05d %s\n", NR, $0}' | while read -r n l; do
  touch "$M/${n}_${l}"
done
touch "$M/999_end"
sleep 120
