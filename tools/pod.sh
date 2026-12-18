#!/usr/bin/env bash
# Render pod helper. Every worker has its own mirror of the project on the pod: /root/w/<name>/ (only that worker writes it).
#   tools/pod.sh push <name>                 copy the project to the pod mirror (no deletes)
#   tools/pod.sh run  <name> '<command>'     run a command inside the mirror
#   tools/pod.sh pull <name> <path> [...]    copy files or folders (relative to the project root) back from the mirror
#   tools/pod.sh blender <name> <script.py> [args...]   run Blender headless on a script (path relative to the project root)
# Render jobs (Blender, browser captures) take one of three shared slots on the pod and run side by side. A command that
# contains perf.mjs runs alone (it waits for the others and holds new ones back), so only those frame times count as
# performance evidence.
set -euo pipefail
POD="${POD:?Set POD to your rendering host}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cmd="${1:?push|run|pull|blender}"; name="${2:?worker name}"; shift 2
dir="/root/w/$name"
case "$cmd" in
  push) ssh "$POD" "mkdir -p $dir" && rsync -az --exclude node_modules --exclude '/out' --exclude .git -e ssh "$ROOT/" "$POD:$dir/" ;;
  run) if printf '%s' "$*" | grep -qE 'blender|chrome|playwright|node (tools|dev|tests)/'; then ssh "$POD" "cd $dir && /root/gpuq $name bash -c $(printf '%q' "$*")"; else ssh "$POD" "cd $dir && $*"; fi ;;
  pull) for p in "$@"; do mkdir -p "$ROOT/$(dirname "$p")"; rsync -az -e ssh "$POD:$dir/$p" "$ROOT/$(dirname "$p")/"; done ;;
  blender) s="$1"; shift; ssh "$POD" "cd $dir && /root/gpuq $name /opt/blender/blender -b --python-exit-code 1 -P $s -- $* 2>&1 | grep -v -E '^(Fra:|Saved:| Time:|Blender [0-9]|Read prefs|$)' | tail -60" ;;
  *) echo "unknown command $cmd" >&2; exit 2 ;;
esac
