#!/bin/bash
# Shared environment for the reproduction scripts.
#
# Everything site-specific is supplied by the caller; nothing is baked into this
# repository. Source it, or export the variables yourself:
#
#   SCO_WORKSPACE   workspace name                         (required)
#   SCO_AEC2        AEC2 cluster to run CCI apps on         (required)
#   SCO_VOLUME_ID   AFS volume id mounted into containers   (required)
#   SCO_SUBDIR      subdirectory of that volume to mount    (default: /)
#   SCO_ZONE        availability zone, e.g. <your-zone>       (required by CCI)
#   SCO_IMAGE       container image with torch + flash-attn (required)
#   SCO_BIN         path to the sco CLI  (default: ~/.sco/bin/sco)
#
# Example (values from `sco config list` / `sco afs volume list`):
#   export SCO_WORKSPACE=... SCO_AEC2=... SCO_VOLUME_ID=... SCO_SUBDIR=/... \
#          SCO_ZONE=... SCO_IMAGE=...
set -uo pipefail

SCO_BIN=${SCO_BIN:-$HOME/.sco/bin/sco}
SCO_WORKSPACE=${SCO_WORKSPACE:?set SCO_WORKSPACE to your SCO workspace name}
SCO_AEC2=${SCO_AEC2:?set SCO_AEC2 to your AEC2 cluster name}
SCO_VOLUME_ID=${SCO_VOLUME_ID:?set SCO_VOLUME_ID to your AFS volume id}
SCO_SUBDIR=${SCO_SUBDIR:-/}
SCO_ZONE=${SCO_ZONE:?set SCO_ZONE to your availability zone, e.g. <your-zone>}
SCO_IMAGE=${SCO_IMAGE:?set SCO_IMAGE to a container image with torch + flash-attn}

export SCO_BIN SCO_WORKSPACE SCO_AEC2 SCO_VOLUME_ID SCO_SUBDIR SCO_ZONE SCO_IMAGE
