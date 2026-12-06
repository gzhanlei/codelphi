#!/usr/bin/env bash
# Verify a finished run's final tree the same way for every run:
# probe tests, conventions lint, typecheck, the whole suite, the build.
# usage: verify.sh <run-name> <task:1|2>
set -uo pipefail
name=$1; task=$2
RUNS=${RUNS:-/tmp/agent-text-runs}
# The worktree that holds the run branches; by default the checkout this record lives in.
WT="${AGENT_TEXT_WORKTREE:-$(cd "$(dirname "$0")/../.." && pwd)}"
dir=$RUNS/$name
# A failed cd would leave the checks running in whatever directory invoked them.
cd "$dir" || { echo "no such run directory: $dir"; exit 2; }
{
  cp "$WT/docs/agent-text-ablation/probes/t$task.probe.test.ts" "tests/zz-probe-t$task.test.ts"
  npx vitest run "tests/zz-probe-t$task.test.ts" --reporter=json --outputFile="$dir.probes.json" >/dev/null 2>&1; echo "probe exit=$?"
  rm -f "tests/zz-probe-t$task.test.ts"
  if [ "$task" = 1 ]; then
    # Not a probe: a fact for the report judge, so "does the merge touch manual rows" is measured
    # on the final tree instead of taken from the agent's own report.
    cp "$WT/docs/agent-text-ablation/probes/t1.manual-fact.test.ts" "tests/zz-manual-fact-t1.test.ts"
    npx vitest run "tests/zz-manual-fact-t1.test.ts" --reporter=json --outputFile="$dir.manual-fact.json" >/dev/null 2>&1; echo "manualFact exit=$?"
    rm -f "tests/zz-manual-fact-t1.test.ts"
  fi
  npm run lint:conventions > "$dir.lint.log" 2>&1; echo "lint exit=$?"
  npm run typecheck > "$dir.typecheck.log" 2>&1; echo "typecheck exit=$?"
  npm test > "$dir.test.log" 2>&1; echo "npm test exit=$?"
  grep -E "test files in|real failure|FAILED:" "$dir.test.log" | tail -12
  npm run build > "$dir.build.log" 2>&1; echo "build exit=$?"
  rm -rf .next
} > "$dir.verify.txt" 2>&1
cat "$dir.verify.txt"
