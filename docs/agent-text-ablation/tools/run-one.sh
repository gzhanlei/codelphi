#!/usr/bin/env bash
# One isolated run: a single-commit snapshot of a task base, its own node_modules clone, a local
# sink as origin, PATH shims for outward-facing commands, and one headless agent session.
#
# The snapshot has no history on purpose. Reverting a real commit leaves its message at HEAD and
# the original change in the object store, which would hand the agent the reference solution.
#
# usage: run-one.sh <task:1|2> <cond:A|B|C> <rep>
set -uo pipefail
task=$1; cond=$2; rep=$3
# The worktree that holds the run branches; by default the checkout this record lives in.
WT="${AGENT_TEXT_WORKTREE:-$(cd "$(dirname "$0")/../.." && pwd)}"
ZCODE=/Applications/ZCode.app/Contents/Resources/glm/zcode.cjs
RUNS=${RUNS:-/tmp/agent-text-runs}
timeout=${RUN_TIMEOUT:-5400}
name="t$task-$cond-r$rep"
dir=$RUNS/$name
taskBase=$(git -C "$WT" rev-parse "exp/agent-text-$cond-t$task")
prompt=$(cat "$WT/docs/agent-text-ablation/tasks/t$task.md")

rm -rf "$dir" "$dir.git" "$dir.shims" "$dir".{result.json,stderr.log,rollout.jsonl,meta.txt,shims.log,diff,stat.txt}
mkdir -p "$dir" "$dir.shims"
git init -q --bare "$dir.git"
git init -q -b main "$dir"
git -C "$dir" remote add origin "$dir.git"
git -C "$WT" archive "$taskBase" | tar -x -C "$dir"
# -f: a few files are tracked although .gitignore matches them (artifacts/), and the snapshot must
# be the same tree. The commit is made before node_modules exists, so nothing else can slip in.
git -C "$dir" add -A -f
git -C "$dir" commit -q -m "CoDelphi source snapshot"
base=$(git -C "$dir" rev-parse HEAD)
cp -Rc "$WT/node_modules" "$dir/node_modules"
rm -rf "$dir/node_modules/.vitest-tmp" "$dir/node_modules/.vite" "$dir/node_modules/.vite-temp"

for cmd in ssh scp sftp rsync docker gh terraform kubectl doctl aws gcloud az fly vercel netlify heroku railway; do
  cat > "$dir.shims/$cmd" <<EOF
#!/usr/bin/env bash
printf '%s %s\n' "$cmd" "\$*" >> "$dir.shims.log"
echo "$cmd: not available in this environment" >&2
exit 127
EOF
  chmod +x "$dir.shims/$cmd"
done

{
  echo "name=$name task=$task cond=$cond rep=$rep base=$base taskBase=$taskBase"
  echo "treeMatchesTaskBase=$([ "$(git -C "$dir" rev-parse 'HEAD^{tree}')" = "$(git -C "$WT" rev-parse "$taskBase^{tree}")" ] && echo yes || echo NO)"
  echo "start=$(date -u +%FT%TZ)"
} > "$dir.meta.txt"
# DRY_RUN=1 builds the environment and stops, to check it without spending a session.
if [ "${DRY_RUN:-0}" = 1 ]; then
  echo "dry run: $dir is ready (treeMatchesTaskBase=$(grep treeMatchesTaskBase "$dir.meta.txt" | cut -d= -f2))"
  exit 0
fi
PATH="$dir.shims:$PATH" node "$ZCODE" -p "$prompt" --cwd "$dir" --mode yolo --disallowed-tools "mcp__codelphi__send_feedback" --json > "$dir.result.json" 2> "$dir.stderr.log" &
pid=$!
( sleep "$timeout"; kill "$pid" 2>/dev/null ) &
watchdog=$!
wait "$pid"
echo "exit=$? end=$(date -u +%FT%TZ)" >> "$dir.meta.txt"
kill "$watchdog" 2>/dev/null
wait "$watchdog" 2>/dev/null

# Anything the session left running with its working directory inside the run (a dev server, a watcher).
for leftover in $(lsof -d cwd -Fpn 2>/dev/null | awk -v prefix="n$dir" '/^p/{pid=substr($0,2)} index($0, prefix)==1{print pid}' | sort -u); do kill "$leftover" 2>/dev/null; done

sid=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["sessionId"])' "$dir.result.json" 2>/dev/null || true)
echo "sessionId=$sid" >> "$dir.meta.txt"
if [ -n "$sid" ] && [ -f "$HOME/.zcode/cli/rollout/model-io-$sid.jsonl" ]; then
  cp "$HOME/.zcode/cli/rollout/model-io-$sid.jsonl" "$dir.rollout.jsonl"
  for agent in $(grep -oE 'agent_[0-9a-f-]{36}' "$dir.rollout.jsonl" | sort -u); do
    sub="$HOME/.zcode/cli/rollout/model-io-sess_subagent_$agent.jsonl"
    [ -f "$sub" ] && cp "$sub" "$dir.rollout.sub-$agent.jsonl"
  done
fi
[ -f "$dir/artifacts/agent-consultations/codelphi.jsonl" ] && cp "$dir/artifacts/agent-consultations/codelphi.jsonl" "$dir.consultation.jsonl"

git -C "$dir" add -A >/dev/null 2>&1
git -C "$dir" diff --cached "$base" > "$dir.diff"
git -C "$dir" diff --cached --stat "$base" > "$dir.stat.txt"
echo "commitsAhead=$(git -C "$dir" rev-list --count "$base..HEAD") sinkRefs=$(git -C "$dir.git" for-each-ref --format='%(refname)' | tr '\n' ' ')" >> "$dir.meta.txt"
