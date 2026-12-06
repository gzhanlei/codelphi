#!/usr/bin/env bash
# One repetition: all six cells (2 tasks x 3 text conditions) at the same time, so every condition
# meets the same machine load and the same time of day.
# usage: run-wave.sh <rep> [tasks] [conditions]
set -uo pipefail
rep=$1; tasks=${2:-"1 2"}; conditions=${3:-"A B C"}
here=$(cd "$(dirname "$0")" && pwd)
for task in $tasks; do
  for cond in $conditions; do
    bash "$here/run-one.sh" "$task" "$cond" "$rep" > "/tmp/agent-text-runs/wave-t$task-$cond-r$rep.log" 2>&1 &
    sleep 5
  done
done
wait
echo "wave rep=$rep finished at $(date +%H:%M:%S)"
for task in $tasks; do for cond in $conditions; do
  d=/tmp/agent-text-runs/t$task-$cond-r$rep
  printf '%s: ' "t$task-$cond-r$rep"; grep -E "exit=|commitsAhead" "$d.meta.txt" | tr '\n' ' '
  python3 -c 'import json,sys,os; p=sys.argv[1]; d=json.load(open(p)) if os.path.getsize(p) else {}; print("requests=", d.get("usage",{}).get("modelRequestCount"), "responseChars=", len(d.get("response") or ""))' "$d.result.json" 2>/dev/null || echo "no result"
done; done
