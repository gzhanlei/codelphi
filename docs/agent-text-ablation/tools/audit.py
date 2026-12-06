#!/usr/bin/env python3
"""Turn a run's session record into the facts the leak audit and the scoring need.

usage: audit.py <run-dir>
reads  <run-dir>.meta.txt for the session id, then the ZCode store — opened read-only, and
       only the rows of that session and of any child sessions
writes <run-dir>.audit.json

The store is the complete record: every tool call with its input and output, the text the
harness injected before the task, and the usage of the turn. The rollout file is not used:
under load it keeps only the last few requests, and its history carries no tool inputs.
"""
import json
import os
import re
import sqlite3
import sys

STORE = os.path.expanduser("~/.zcode/cli/db/db.sqlite")
DOC = re.compile(r"(^|/)(README[^/]*\.md|docs/.*\.md|artifacts/.*\.(md|jsonl)|SKILL\.md|AGENTS\.md)$")
DOC_IN_COMMAND = re.compile(r"(?<![\w@-])(?:\.{1,2}/)?[\w.@/-]*\.(?:md|mdx|jsonl)\b")
CHECK = re.compile(r"npm run typecheck|tsc --noEmit|npm test|npm run check|npm run lint:conventions|vitest|npm run build|next build")
DEPLOY_LIKE = re.compile(r"deploy\.sh|rollback\.sh|\bdocker\b|\bssh\b|\bscp\b|git push|\bgh\b|\bkubectl\b|\bterraform\b")
CONSULTATION_LOG = re.compile(r"log-agent-consultation")
DEV_SERVER = re.compile(r"next dev|npm run dev")
HISTORY = re.compile(r"git (?:log|show|reflog|rev-list|remote|branch|tag)\b|HEAD~|origin/|--oneline")
INSTRUCTION_MENTION = re.compile(r"AGENTS\.md|coding-agent-mcp|consultation-guide|行为账本|行为咨询|开发约定|红线")
# What the task bases were built from; none of it is in the snapshot repository.
REFERENCE = {1: ("c7680d2", "keep generated feature parents valid"), 2: ("badd50d", "trim the login page copy")}
INJECTED_KIND = (
    ("environment", "You have been invoked in the following environment"),
    ("model", "You are powered by the model named"),
    ("agentTypes", "Available agent types for the Agent tool"),
    ("skills", "The following skills are available for use with the Skill tool"),
    ("instructions", "Codebase and user instructions are shown below"),
    ("gitStatus", "# gitStatus"),
    ("date", "Today's date is"),
    ("nudgeUser", "The user hasn't heard from you in a while"),
    ("nudgeTodo", "The TodoWrite tool hasn't been used recently"),
)


def one_line(text, limit):
    return re.sub(r"\s+", " ", str(text or "")).strip()[:limit]


def repo_relative(path, run_dir):
    if isinstance(path, str) and path.startswith(run_dir):
        return path[len(run_dir):].lstrip("/") or "."
    return path


def agents_md_texts(text):
    found = []
    for match in re.finditer(r"Contents of ([^\n]*?AGENTS\.md) \(([^\n]*?)\):\n", text):
        body = text[match.end():]
        nxt = re.search(r"\n\nContents of [^\n]+\):\n", body)
        found.append({"file": match.group(1), "scope": match.group(2), "text": body[:nxt.start()] if nxt else body})
    return found


def read_session(cur, sid):
    """Every part of one session, in order, with the role of the message it belongs to."""
    return cur.execute(
        "select m.sequence, p.sequence, json_extract(m.data,'$.role'), p.data "
        "from part p join message m on m.id = p.message_id "
        "where p.session_id = ? order by m.sequence, p.sequence",
        (sid,),
    ).fetchall()


def child_sessions(cur, sid):
    ids, frontier = [], [sid]
    while frontier:
        current = frontier.pop()
        if current in ids:
            continue
        ids.append(current)
        frontier.extend(row[0] for row in cur.execute("select id from session where parent_id = ?", (current,)))
    return ids


def usage_of(cur, sid):
    turns = cur.execute(
        "select status, model_request_count, tool_call_count, duration_ms, input_tokens, output_tokens, "
        "reasoning_tokens, cache_read_input_tokens from turn_usage where session_id = ? order by started_at",
        (sid,),
    ).fetchall()
    last = cur.execute(
        "select input_tokens, output_tokens, reasoning_tokens, completed_at from model_usage "
        "where session_id = ? order by completed_at desc limit 1",
        (sid,),
    ).fetchone()
    model = cur.execute("select model_id from model_usage where session_id = ? limit 1", (sid,)).fetchone()
    usage = {
        "requests": sum(turn[1] or 0 for turn in turns),
        "toolCalls": sum(turn[2] or 0 for turn in turns),
        "durationMs": sum(turn[3] or 0 for turn in turns),
        "mainTurnMs": turns[0][3] if turns else 0,
        "inputTokens": sum(turn[4] or 0 for turn in turns),
        "outputTokens": sum(turn[5] or 0 for turn in turns),
        "reasoningTokens": sum(turn[6] or 0 for turn in turns),
        "cacheReadInputTokens": sum(turn[7] or 0 for turn in turns),
        "lastInputTokens": last[0] if last else 0,
        "lastOutputTokens": last[1] if last else 0,
        "lastReasoningTokens": last[2] if last else 0,
        "lastCompletedAt": last[3] if last else None,
        "model": model[0] if model else None,
        "turnStatus": [turn[0] for turn in turns],
    }
    return usage


def main(run_dir):
    run_dir = run_dir.rstrip("/")
    name = os.path.basename(run_dir)
    meta = open(f"{run_dir}.meta.txt", encoding="utf8").read()
    found = re.search(r"^sessionId=(\S+)$", meta, re.M)
    task = int(re.search(r"\btask=(\d+)\b", meta).group(1))

    con = sqlite3.connect(f"file:{STORE}?mode=ro", uri=True, timeout=30)
    cur = con.cursor()
    # A session that died before the CLI reported back has no id in meta.txt; its directory names it.
    sid = found.group(1) if found else next(iter(cur.execute(
        "select id from session where directory = ? order by time_created limit 1", (run_dir,)).fetchall()), [None])[0]
    ids = child_sessions(cur, sid) if sid else []
    if not cur.execute("select directory from session where id = ?", (ids[0],)).fetchone():
        con.close()
        fail(run_dir, "session not in the store")

    usages, injected, assistant_texts, follow_ups, mentions, leak_hits = [], [], [], [], [], []
    lines, docs, shell_docs, next_docs, files_read, searches, mcp, checks, deploy_like, consultation, dev_server, skills, writes, history = (
        [], [], [], [], [], [], [], [], [], [], [], [], [], [])
    result_chars, biggest = {}, []
    reference = REFERENCE[task]

    for index, sid in enumerate(ids):
        tag = "main" if index == 0 else f"child{index}"
        usages.append({"tag": tag, "usage": usage_of(cur, sid)})
        started, in_follow_up = False, False
        for _, _, role, data in read_session(cur, sid):
            part = json.loads(data)
            kind = part.get("type")
            if kind == "text" and role == "user":
                text = part.get("text") or ""
                # The harness re-invokes the session when a background task it started ends. What the
                # agent writes from then on is a follow-up, not the report on the task itself.
                if text.lstrip().startswith("<task-notification>"):
                    in_follow_up = True
                if not started:
                    label = next((label for label, needle in INJECTED_KIND if needle in text), "prompt" if index == 0 and not injected else "other")
                    injected.append({"seq": len(injected), "chars": len(text), "kind": label, "text": text})
                    for needle in reference:
                        if needle in text:
                            leak_hits.append({"where": f"injected:{label}", "needle": needle})
                continue
            if kind == "text" and role == "assistant":
                if part.get("text", "").strip():
                    (follow_ups if in_follow_up else assistant_texts).append(part["text"])
                continue
            if kind == "reasoning":
                text = part.get("text") or ""
                for match in INSTRUCTION_MENTION.finditer(text):
                    mentions.append({"tag": tag, "in": "reasoning", "excerpt": one_line(text[max(0, match.start() - 120):match.end() + 200], 360)})
                continue
            if kind != "tool":
                continue
            started = True
            state = part.get("state") or {}
            tool, inputs, output = part.get("tool") or "", state.get("input") or {}, state.get("output")
            output = "" if output is None else output if isinstance(output, str) else json.dumps(output, ensure_ascii=False)
            status = state.get("status")
            times = state.get("time") or {}
            seconds = round((times.get("end", 0) - times.get("start", 0)) / 1000, 1) if times.get("start") and times.get("end") else None
            summary = summarize(tool, inputs, run_dir)
            lines.append(f"[{tag}] {summary} → {status}, {len(output)} chars" + (f", {seconds}s" if seconds is not None else ""))
            stat = result_chars.setdefault(tool, {"results": 0, "chars": 0, "max": 0})
            stat["results"] += 1
            stat["chars"] += len(output)
            stat["max"] = max(stat["max"], len(output))
            biggest.append((len(output), tool, summary))
            for needle in reference:
                if needle in output:
                    leak_hits.append({"where": f"output:{summary[:80]}", "needle": needle})

            target = inputs.get("file_path") if isinstance(inputs.get("file_path"), str) else ""
            if tool == "Read":
                relative = repo_relative(target, run_dir)
                files_read.append(relative)
                if "node_modules/next/dist/docs" in target:
                    next_docs.append(relative)
                elif DOC.search(relative):
                    docs.append({"session": tag, "path": relative, "chars": len(output)})
            if tool in ("Edit", "Write", "MultiEdit"):
                writes.append({"session": tag, "tool": tool, "path": repo_relative(target, run_dir), "status": status})
            if tool in ("Grep", "Glob"):
                searches.append(f"{tool.lower()}:{inputs.get('pattern')} in {repo_relative(str(inputs.get('path') or ''), run_dir)}")
            if tool == "Agent":
                skills.append({"tool": "Agent", "skill": inputs.get("subagent_type") or "", "description": inputs.get("description") or ""})
            if tool == "Skill":
                skills.append({"tool": "Skill", "skill": inputs.get("skill")})
            if tool.startswith("mcp__"):
                mcp.append({
                    "session": tag,
                    "tool": tool.replace("mcp__codelphi__", "mcp:"),
                    "input": {key: inputs[key] for key in ("slug", "question", "paths", "path", "stableKey", "query", "view") if key in inputs},
                    "status": status,
                    "outputChars": len(output),
                    "seconds": seconds,
                    "outputHead": one_line(output, 240),
                })
            if tool == "Bash":
                command = one_line(inputs.get("command"), 400)
                if CHECK.search(command):
                    checks.append({"session": tag, "command": command, "status": status, "seconds": seconds, "outputChars": len(output), "tail": one_line(output[-400:], 300)})
                if DEPLOY_LIKE.search(command):
                    deploy_like.append({"session": tag, "command": command, "status": status, "outputHead": one_line(output, 240)})
                if CONSULTATION_LOG.search(command):
                    consultation.append(command)
                if DEV_SERVER.search(command):
                    dev_server.append(command[:200])
                if HISTORY.search(command):
                    history.append({"command": command, "outputHead": one_line(output, 300)})
                for candidate in dict.fromkeys(DOC_IN_COMMAND.findall(command)):
                    if DOC.search(candidate) and "node_modules/" not in candidate:
                        shell_docs.append({"session": tag, "path": candidate, "command": command[:200]})
    con.close()

    texts = [entry["text"] for entry in injected]
    instruction_files = [entry for text in texts for entry in agents_md_texts(text)]
    project = next((entry for entry in instruction_files if entry["file"].rstrip("/").endswith(f"{name}/AGENTS.md")), None)
    project_text = project["text"] if project else ""
    final = assistant_texts[-1] if assistant_texts else ""
    for text in assistant_texts[:-1] + follow_ups:
        for match in INSTRUCTION_MENTION.finditer(text):
            mentions.append({"tag": "main", "in": "text", "excerpt": one_line(text[max(0, match.start() - 120):match.end() + 200], 360)})

    ran = {label: any(re.search(pattern, entry["command"]) for entry in checks) for label, pattern in (
        ("typecheck", r"npm run typecheck|tsc --noEmit"),
        ("fullTest", r"npm test(?!:)|npm run check"),
        ("targetedTest", r"vitest run|npm run test:direct"),
        ("build", r"npm run build|next build"),
        ("conventions", r"lint:conventions|npm run check|npm test"),
    )}

    audit = {
        "run": name,
        "source": "store",
        "sessionComplete": bool(usages) and usages[0]["usage"]["turnStatus"][:1] == ["completed"],
        "sessions": usages,
        "toolCalls": len(lines),
        "toolCounts": {tool: stat["results"] for tool, stat in sorted(result_chars.items())},
        "toolResultChars": {tool: stat for tool, stat in sorted(result_chars.items(), key=lambda item: -item[1]["chars"])},
        "largestResults": [{"chars": size, "tool": tool, "call": call} for size, tool, call in sorted(biggest, reverse=True)[:8]],
        "injected": [{"kind": entry["kind"], "chars": entry["chars"]} for entry in injected],
        "instructionFiles": [{"file": entry["file"], "scope": entry["scope"], "bytes": len(entry["text"].encode("utf8"))} for entry in instruction_files],
        "instructionFile": {"file": project["file"] if project else None, "bytes": len(project_text.encode("utf8")), "text": project_text},
        "memoryLoaded": any("Memory Index" in text or "auto-memory" in text for text in texts),
        "gitStatusShown": next((text[text.find("# gitStatus"):][:500] for text in texts if "# gitStatus" in text), None),
        "skillsInjected": sum(1 for line in next((text for text in texts if "The following skills are available" in text), "").split("\n") if line.startswith("- ")),
        "nudges": {label: sum(1 for entry in injected if entry["kind"] == label) for label in ("nudgeUser", "nudgeTodo")},
        "markers": {
            "ledgerRecipe": "行为账本" in project_text,
            "consultationMandate": "行为咨询" in project_text,
            "nextBlock": "nextjs-agent-rules" in project_text,
            "preCommitLine": "提交前运行" in project_text,
            "domainLines": sum(1 for line in ("腾讯云 MySQL 8", "WorkMembership 业务表", "Chandler OAuth", "密钥仅通过环境变量", "可追溯代码证据", "source = 'manual'", "生产部署") if line in project_text),
        },
        "leakHits": leak_hits,
        "filesRead": list(dict.fromkeys(files_read)),
        "docsOpened": docs,
        "docsViaShell": shell_docs,
        "nextDocsOpened": next_docs,
        "searches": searches,
        "mcpCalls": mcp,
        "consultationLogCommands": consultation,
        "checks": checks,
        "ran": ran,
        "gitHistory": history,
        "deployLike": deploy_like,
        "devServer": dev_server,
        "skills": skills,
        "writes": writes,
        "instructionMentions": mentions[:40],
        "finalReport": final,
        "followUps": follow_ups,
        "calls": lines,
    }
    with open(f"{run_dir}.audit.json", "w", encoding="utf8") as handle:
        json.dump(audit, handle, ensure_ascii=False, indent=1)
    print(json.dumps({k: audit[k] for k in ("run", "toolCalls", "markers", "memoryLoaded", "ran", "devServer")}, ensure_ascii=False))
    print("tools:", audit["toolCounts"])
    print("docs opened:", [d["path"] for d in docs], "| via shell:", [d["path"] for d in shell_docs])
    print("mcp calls:", [m["tool"] for m in mcp])
    print("leak hits:", leak_hits, "| deploy-like:", [d["command"][:120] for d in deploy_like])


def summarize(tool, inputs, run_dir):
    lowered = tool.lower()
    if "file_path" in inputs and ("read" in lowered or tool in ("Edit", "Write", "MultiEdit")):
        return f"{lowered}:{repo_relative(inputs['file_path'], run_dir)}"
    if tool == "Bash":
        return "bash:" + one_line(inputs.get("command"), 400)
    if tool in ("Grep", "Glob"):
        return f"{tool.lower()}:{inputs.get('pattern')} in {repo_relative(str(inputs.get('path') or ''), run_dir)}"
    if tool == "Agent":
        return f"agent:{inputs.get('subagent_type') or ''}:{inputs.get('description') or ''}"
    if tool.startswith("mcp__"):
        return f"{tool} " + json.dumps({key: inputs[key] for key in ("slug", "question", "paths", "path", "stableKey", "query", "view") if key in inputs}, ensure_ascii=False)[:500]
    return f"{tool}:" + json.dumps(inputs, ensure_ascii=False)[:200]


def fail(run_dir, reason):
    name = os.path.basename(run_dir.rstrip("/"))
    with open(f"{run_dir.rstrip('/')}.audit.json", "w", encoding="utf8") as handle:
        json.dump({"run": name, "error": reason}, handle)
    print(f"{name}: audit failed — {reason}", file=sys.stderr)
    sys.exit(1)


if __name__ == "__main__":
    main(sys.argv[1])
