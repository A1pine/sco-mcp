#!/bin/bash
# Run a whole script as a CCI app on the debug cluster with the AFS volume mounted.
#
#   scripts/sco-run.sh <app-name> <script> [image] [spec] [cpu] [mem] [gpu]
#
# Site-specific values (workspace, cluster, volume, zone, image) come from the
# environment; see scripts/sco-env.sh.
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=sco-env.sh
. "$here/sco-env.sh"

APP=${1:?app}
SCRIPT=${2:?script}
IMAGE=${3:-$SCO_IMAGE}
SPEC=${4:-n6ls.iu.i40.1.8c128g}
CPU=${5:-8}
MEM=${6:-128GiB}
GPU=${7:-1}

call() { node "$here/mcp-call.mjs" "$@"; }

args=$(mktemp)
node -e '
const fs = require("fs");
const [app, script, image, spec, cpu, mem, gpu, ws, aec2, vol, subdir, zone] = process.argv.slice(1);
process.stdout.write(JSON.stringify({
  appName: app, workspace: ws, confirm: true,
  spec: {
    displayName: app,
    resourcePool: { name: aec2 },
    resourceSpec: { name: spec },
    priority: "NORMAL", quotaType: "RESERVED", replicas: 1,
    containers: [{
      name: "main", image, cpu, gpu: Number(gpu), memory: mem,
      command: ["bash", "-c", fs.readFileSync(script, "utf8")],
      mounts: [{ id: vol, mountPath: "/data", subdir, zone, type: "PV_AFS" }],
    }],
  },
}));
' "$APP" "$SCRIPT" "$IMAGE" "$SPEC" "$CPU" "$MEM" "$GPU" \
  "$SCO_WORKSPACE" "$SCO_AEC2" "$SCO_VOLUME_ID" "$SCO_SUBDIR" "$SCO_ZONE" > "$args"

for attempt in 1 2 3 4; do
  out=$(call sco_cci_app_create "$(cat "$args")" 2>&1)
  echo "$out" | tail -2
  if ! echo "$out" | grep -q "AlreadyExists\\|already exists"; then break; fi
  echo "name still reserved; retrying in 45s"
  sleep 45
done
rm -f "$args"
