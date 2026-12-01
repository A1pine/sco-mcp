#!/bin/bash
# Decode the log a job mirrored into AFS marker filenames.
#
#   scripts/sco-log.sh <marker-dir-name>        # e.g. modepd/mark-repro
#
# Site-specific values come from the environment; see scripts/sco-env.sh.
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=sco-env.sh
. "$here/sco-env.sh"

NAME=${1:-modepd/log}

tmp=$(mktemp)
"$SCO_BIN" afs volume ls -i "$SCO_VOLUME_ID" -d "$SCO_SUBDIR/work/$NAME" > "$tmp" 2>&1 \
  || { cat "$tmp"; rm -f "$tmp"; exit 1; }

# The emitter writes 000_<tag>_<epoch>, 00001_<b64>, ..., 999_end. Sort by the
# numeric prefix, drop the tag/end markers, and concatenate payload chunks.
LC_ALL=C sort -t_ -k1,1n "$tmp" \
  | grep -E '^[0-9]{5}_' \
  | sed -E 's/^[0-9]+_//' \
  | tr -d '\n' \
  | base64 -d 2>/dev/null

echo
grep -oE '^000_[A-Z]+_[0-9]+' "$tmp" | head -1
rm -f "$tmp"
