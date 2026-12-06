#!/usr/bin/env bash
# After runs finish: audit each transcript, verify each final tree, score the mechanical
# dimensions, and copy the compact record into results/runs/. The runs go in parallel.
# usage: collect-wave.sh <run-name>...      e.g. collect-wave.sh t1-A-r2 t2-C-r2
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
# RESULTS_DIR moves the whole record (the default is the main experiment's).
out="${RESULTS_DIR:+$RESULTS_DIR/runs}"
out="${out:-$here/../results/runs}"
mkdir -p "$out"
for name in "$@"; do
  [[ "$name" =~ ^t[12]-[A-Z]-r[0-9]+$ ]] || { echo "not a run name: $name"; exit 2; }
  [ -d "/tmp/agent-text-runs/$name" ] || { echo "no such run directory: $name"; exit 2; }
  task=${name:1:1}; cond=${name:3:1}; rep=${name:6}
  (
    python3 "$here/audit.py" "/tmp/agent-text-runs/$name" > "/tmp/agent-text-runs/$name.audit.txt" 2>&1
    bash "$here/verify.sh" "$name" "$task" > "/tmp/agent-text-runs/$name.verify.txt" 2>&1
    python3 "$here/score.py" "$name" "$task" "$cond" "$rep" > "/tmp/agent-text-runs/$name.score.txt" 2>&1
    for suffix in score.json audit.json diff stat.txt meta.txt consultation.jsonl verify.txt probes.json manual-fact.json; do
      [ -f "/tmp/agent-text-runs/$name.$suffix" ] && cp "/tmp/agent-text-runs/$name.$suffix" "$out/"
    done
  ) &
done
wait
echo "collected at $(date +%H:%M:%S): $*"
for name in "$@"; do printf '%s  ' "$name"; cat "/tmp/agent-text-runs/$name.score.txt"; done
