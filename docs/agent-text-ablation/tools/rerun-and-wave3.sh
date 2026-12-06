#!/usr/bin/env bash
# Launch the two reruns of repetition 2 together with the six runs of repetition 3: eight at
# once, so they meet the same load. The interrupted originals are moved aside, not deleted.
# usage: rerun-and-wave3.sh
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
RUNS=${RUNS:-/tmp/agent-text-runs}
kept="$RUNS-interrupted"
mkdir -p "$kept"
for run in "1 A" "2 B"; do
  set -- $run
  name="t$1-$2-r2"
  for path in "$RUNS/$name" "$RUNS/$name".*; do
    [ -e "$path" ] && [ ! -d "$kept/$(basename "$path")" ] && mv "$path" "$kept/"
  done
done
for run in "1 A 2" "2 B 2"; do
  set -- $run
  bash "$here/run-one.sh" "$1" "$2" "$3" > "$RUNS/rerun-t$1-$2-r$3.log" 2>&1 &
  sleep 5
done
bash "$here/run-wave.sh" 3
