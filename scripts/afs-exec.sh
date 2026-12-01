#!/bin/bash
# Run a shell snippet, or a script file, in a throwaway CCI container that has the
# AFS volume mounted, and print whatever it wrote.
#
#   scripts/afs-exec.sh '<shell snippet>' [cpu] [mem]
#   scripts/afs-exec.sh @scripts/collect_results.py [cpu] [mem]
#
# With @file, the file is uploaded into the container (base64) and executed with
# python3 when it ends in .py, otherwise with bash.
#
# Output comes back through AFS marker filenames because the CCI log endpoint
# drops the output of long-running containers.
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=sco-env.sh
. "$here/sco-env.sh"

ARG=${1:?snippet or @file}
CPU=${2:-4}
MEM=${3:-16GiB}
STAMP=$(( $(date +%s) % 100000 ))
APP=me$STAMP
RUNDIR=exec-$STAMP
MARK=mark-$RUNDIR
BASEDIR=/data/work/modepd

if [ "${ARG:0:1}" = "@" ]; then
  FILE=${ARG:1}
  TMPD=$(mktemp -d)
  split -b 60000 "$FILE" "$TMPD/part-"
  UPLOAD=""
  for part in "$TMPD"/part-*; do
    b64=$(base64 < "$part" | tr -d '\n')
    UPLOAD+="echo '$b64' | base64 -d >> \$RUNDIR/payload; "
  done
  case "$FILE" in
    *.py) RUN="python3 \$RUNDIR/payload" ;;
    *) RUN="bash \$RUNDIR/payload" ;;
  esac
  SNIP="mkdir -p \$RUNDIR; : > \$RUNDIR/payload; $UPLOAD$RUN"
  rm -rf "$TMPD"
else
  SNIP=$ARG
fi

cat > /tmp/"$APP".sh <<EOS
set -u
B=$BASEDIR
RUNDIR="\$B/$RUNDIR"
M="\$B/$MARK"
L="\$B/$RUNDIR.log"
rm -rf "\$M" "\$RUNDIR"
mkdir -p "\$M" "\$RUNDIR"
exec >>"\$L" 2>&1
echo "=== exec \$(date -u) on \$(hostname)"
$SNIP
echo "=== end \$(date -u)"
base64 < "\$L" | tr '/+' '_-' | fold -w 100 | awk '{printf "%05d %s\n", NR, \$0}' | while read -r n l; do
  touch "\$M/\${n}_\${l}"
done
touch "\$M/999_end"
sleep 90
EOS

"$here/sco-run.sh" "$APP" /tmp/"$APP".sh "" n6ls.iu.i40.4c16g "$CPU" "$MEM" 0 2>&1 | tail -2
for _ in $(seq 1 24); do
  if "$SCO_BIN" afs volume ls -i "$SCO_VOLUME_ID" -d "$SCO_SUBDIR/work/modepd/$MARK" 2>/dev/null | grep -q 999_end; then
    break
  fi
  sleep 15
done
"$SCO_BIN" afs volume ls -i "$SCO_VOLUME_ID" -d "$SCO_SUBDIR/work/modepd/$MARK" 2>&1 \
  | grep -E '^[0-9]{5}_' | sort | sed -E 's/^[0-9]+_//' | tr -d '\n' | base64 -d 2>/dev/null
echo
