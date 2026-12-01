#!/bin/bash
# Pull the reproduction's results out of AFS into results/ in this repo.
#
# The snippet is uploaded as a script file (scripts/collect_results.py) and run by
# afs-exec.sh, so nothing large goes through the command line.
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$here/../results"
out="$here/../results/raw-$(date +%Y%m%d-%H%M).txt"
"$here/afs-exec.sh" @scripts/collect_results.py 4 16GiB | tee "$out"
echo "wrote $out"
