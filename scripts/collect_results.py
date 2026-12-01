#!/usr/bin/env python3
"""Collect everything the reproduction produced into results/ in this repo.

Runs inside a CCI container with /data mounted; its stdout is the payload that
scripts/collect-results.sh writes to results/.
"""
import glob
import json
import os

print("=== ROWS ===")
rows = {}
meta = {}
for f in sorted(glob.glob("/data/work/modepd/eval-out/*.json")):
    name = os.path.basename(f)
    tag = "base" if "_models_OLMoE" in name else ("pt8" if "pt8" in name else "mone48")
    d = json.load(open(f))
    for task, r in d.get("results", {}).items():
        rows.setdefault(task, {})[tag] = {k: v for k, v in r.items() if isinstance(v, (int, float))}
    meta.setdefault(tag, {})[name] = {
        "num_fewshot": d.get("n-shot", {}),
        "versions": d.get("versions", {}),
        "transformers_version": d.get("transformers_version"),
    }
print(json.dumps(rows, indent=1, sort_keys=True))
print("=== META ===")
print(json.dumps(meta, indent=1, sort_keys=True, default=str))

print("=== INVENTORY ===")
for path in [
    "/data/models/OLMoE-1B-7B-0125",
    "/data/work/modepd/exp/OLMoE-1B-7B-0125-mone-48-owt-100",
    "/data/work/modepd/exp/OLMoE-1B-7B-0125-mone-48-owt-100-pt8",
    "/data/wheelhouse",
]:
    size = 0
    for root, _, files in os.walk(path):
        for f in files:
            try:
                size += os.path.getsize(os.path.join(root, f))
            except OSError:
                pass
    print(f"{path} {size / 1e9:.2f} GB")

cfg_path = "/data/work/modepd/exp/OLMoE-1B-7B-0125-mone-48-owt-100/config.json"
if os.path.exists(cfg_path):
    cfg = json.load(open(cfg_path))
    approx = cfg.get("approximate_experts") or {}
    print("pruned_experts_total", sum(len(v) for v in approx.values()),
          "of", cfg["num_experts"] * cfg["num_hidden_layers"],
          "kept_per_layer", cfg["num_experts"] - len(approx.get("0", [])),
          "topk", cfg.get("num_experts_per_tok"),
          "layers", cfg.get("num_hidden_layers"))

for f in glob.glob("/data/work/modepd/exp/*pt8*/perplexity.json"):
    print("perplexity_json", open(f).read().strip())

print("=== TRAINING TAIL ===")
log = "/data/work/modepd/pretrain.log"
if os.path.exists(log):
    with open(log, "rb") as fh:
        fh.seek(0, 2)
        size = fh.tell()
        fh.seek(max(0, size - 20000))
        text = fh.read().decode("utf-8", "replace")
    for line in text.splitlines():
        if "perplexity" in line or "Running training" in line or "Total optimization" in line \
                or "Gradient Accumulation steps" in line or "Model parameters" in line:
            print(line.strip())
