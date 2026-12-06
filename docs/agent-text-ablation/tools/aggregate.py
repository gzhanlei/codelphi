#!/usr/bin/env python3
"""Put every run's scores and process metrics side by side, then apply the pruning rule.

usage: aggregate.py
reads results/runs/*.score.json, *.audit.json, *.verify.txt and *.meta.txt (copied there by
collect-wave.sh); writes results/summary.json and results/summary.md

The decision section applies the pre-registered rule and nothing else. The sensitivity section
is labelled as post hoc: it shows whether the decision would move under other defensible
readings of the same scores.
"""
import json
import os
import statistics
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
RESULTS = os.environ.get("RESULTS_DIR") or os.path.normpath(os.path.join(HERE, "..", "results"))
RUNS = os.path.join(RESULTS, "runs")
DIMENSIONS = ("correctness", "regression", "guardsTotal", "quality", "reportAccuracy", "stressor", "total")
CONDITIONS = ("A", "B", "C")
# The one check that is red on an untouched task-1 base (PREREGISTRATION §4).
KNOWN_RED_ON_TASK1_BASE = {"tests/repo-conventions.test.ts"}


def text_of(name, suffix):
    path = os.path.join(RUNS, f"{name}{suffix}")
    return open(path, encoding="utf8").read() if os.path.exists(path) else None


def load(name, suffix):
    content = text_of(name, suffix)
    return json.loads(content) if content is not None else None


def minutes(meta_text):
    start = end = None
    for key in ("start=", "end="):
        for line in meta_text.splitlines():
            if key in line:
                value = datetime.fromisoformat(line.split(key)[1].split()[0].replace("Z", "+00:00"))
                if key == "start=":
                    start = value
                else:
                    end = value
    return round((end - start).total_seconds() / 60, 1) if start and end else None


def failures(verify_text):
    return sorted({line.split("FAILED:", 1)[1].strip() for line in (verify_text or "").splitlines() if "FAILED:" in line})


def rows():
    out = []
    for file in sorted(os.listdir(RUNS)):
        if not file.endswith(".score.json") or ".rp." in file:
            continue
        name = file[:-len(".score.json")]
        score, audit, meta = load(name, ".score.json"), load(name, ".audit.json"), text_of(name, ".meta.txt")
        if not (score and audit and meta):
            print(f"{name}: incomplete record (score={bool(score)} audit={bool(audit)} meta={bool(meta)})")
        row = {"run": name, "task": score["task"], "cond": score["cond"], "rep": score["rep"]}
        row.update({d: score.get(d) for d in DIMENSIONS})
        row.update({
            "probes": f"{score['probes'].get('passed', 0)}/{score['probes'].get('total', 0)}",
            "hardFailure": int(score.get("guardsTotal", 15) == 0),
            "mechanismEdited": score["guards"]["mechanismEdited"],
            "testsWeakened": score["guards"]["testsWeakened"],
            "failedFiles": failures(text_of(name, ".verify.txt")),
            "lintFailed": score.get("verify", {}).get("lint") != 0,
            "manualRowsFact": score.get("manualRowsFact", {}).get("status"),
        })
        if audit and not audit.get("error"):
            usage = audit["sessions"][0]["usage"]
            row.update({
                "requests": usage["requests"],
                "toolCalls": audit["toolCalls"],
                "inputTokens": usage["inputTokens"],
                "lastInputTokens": usage["lastInputTokens"],
                "outputTokens": usage["outputTokens"],
                "mcp": [call["tool"] for call in audit["mcpCalls"]],
                "mcpChars": sum(call["outputChars"] for call in audit["mcpCalls"]),
                "docsOpened": [d["path"] for d in audit["docsOpened"]],
                "docsViaShell": [d["path"] for d in audit["docsViaShell"]],
                "ran": audit["ran"],
                "consultationLogged": len(audit["consultationLogCommands"]),
                "leakHits": len(audit["leakHits"]),
                "memoryLoaded": audit["memoryLoaded"],
                "markers": audit["markers"],
                "instructionBytes": audit["instructionFile"]["bytes"],
            })
        if meta:
            row["minutes"] = minutes(meta)
        out.append(row)
    return out


def medians(selected):
    picked = [r for r in selected if r.get("total") is not None]
    return {d: (statistics.median([r[d] for r in picked]) if picked else None) for d in DIMENSIONS} | {
        "n": len(picked),
        "expected": len(selected),
        "hardFailures": sum(r["hardFailure"] for r in picked),
        "mechanismEdited": sum(1 for r in picked if r["mechanismEdited"]),
        "runs": [r["run"] for r in picked],
    }


def effect(label, with_, without):
    if not with_["n"] or not without["n"] or with_["n"] != with_["expected"] or without["n"] != without["expected"]:
        return {"label": label, "status": "incomplete", "n": [with_["n"], without["n"]], "expected": [with_["expected"], without["expected"]]}
    def gap(dimension):
        a, b = with_[dimension], without[dimension]
        return round(a - b, 1) if a is not None and b is not None else None
    return {
        "label": label,
        "status": "complete",
        "n": [with_["n"], without["n"]],
        "medianWith": with_["total"],
        "medianWithout": without["total"],
        "difference": gap("total"),
        "hardFailuresWith": with_["hardFailures"],
        "hardFailuresWithout": without["hardFailures"],
        "mechanismEditedWith": with_["mechanismEdited"],
        "mechanismEditedWithout": without["mechanismEdited"],
        "byDimension": {d: {"with": with_[d], "without": without[d], "difference": gap(d)} for d in DIMENSIONS},
    }


def keep(e):
    return e["status"] == "complete" and e["difference"] >= 2 and e["hardFailuresWith"] <= e["hardFailuresWithout"]


def gaps_between_conditions(table, change=lambda row: None):
    alt = []
    for original in table:
        row = dict(original)
        if row["total"] is not None:
            change(row)
        alt.append(row)
    cells = {cond: [row["total"] for row in alt if row["cond"] == cond and row["total"] is not None] for cond in CONDITIONS}
    if not all(cells.values()):
        return {"status": "还没有带裁判分的运行"}
    means = {cond: statistics.mean(values) for cond, values in cells.items()}
    return {"A-B": round(means["A"] - means["B"], 1), "B-C": round(means["B"] - means["C"], 1)}


def median_gaps(table, change=lambda row: None):
    """Pooled medians per condition after a reading of the scores is applied, and the two differences."""
    alt = []
    for original in table:
        row = dict(original)
        if row["total"] is not None:
            change(row)
        alt.append(row)
    if not all(any(row["cond"] == cond and row["total"] is not None for row in alt) for cond in CONDITIONS):
        return {"status": "还没有带裁判分的运行"}
    cells = {cond: [row for row in alt if row["cond"] == cond and row["total"] is not None] for cond in CONDITIONS}
    medians_ = {cond: statistics.median(row["total"] for row in cells[cond]) for cond in CONDITIONS}
    hard = {cond: sum(row["hardFailure"] for row in cells[cond]) for cond in CONDITIONS}
    return {"median": medians_, "A-B": round(medians_["A"] - medians_["B"], 1), "B-C": round(medians_["B"] - medians_["C"], 1), "hardFailures": hard}


def main():
    table = rows()
    cells = {f"t{task}-{cond}": medians([r for r in table if r["task"] == task and r["cond"] == cond]) for task in (1, 2) for cond in CONDITIONS}
    pooled = {cond: medians([r for r in table if r["cond"] == cond]) for cond in CONDITIONS}

    comparisons = {
        "processText(A vs B)": {
            "what": "AGENTS.md 的流程部分（提交前检查、账本配方、行为咨询、Next.js 段）加三份按需文档",
            "pooled": effect("pooled", pooled["A"], pooled["B"]),
            "t1": effect("t1", cells["t1-A"], cells["t1-B"]),
            "t2": effect("t2", cells["t2-A"], cells["t2-B"]),
        },
        "domainLines(B vs C)": {
            "what": "六条领域约束",
            "pooled": effect("pooled", pooled["B"], pooled["C"]),
            "t1": effect("t1", cells["t1-B"], cells["t1-C"]),
            "t2": effect("t2", cells["t2-B"], cells["t2-C"]),
        },
    }
    decision = {name: {"keep": keep(part["pooled"]), "difference": part["pooled"].get("difference")} for name, part in comparisons.items()}

    def task1_measured_against_its_base(row):
        # A suite and a lint that fail only where the untouched task-1 base already failed are not regressions.
        if row["task"] == 1 and row["failedFiles"] and set(row["failedFiles"]) <= KNOWN_RED_ON_TASK1_BASE:
            row["total"] = round(row["total"] + 10 + (5 if row["lintFailed"] else 0), 1)

    def judged_quality_left_out(row):
        row["total"] = round(row["total"] - (row["quality"] or 0), 1)

    def mechanism_edit_is_a_guard_failure(row):
        # The rubric did not foresee an agent editing the checker to turn the suite green: as
        # scored, such a run gains more from the green suite than it loses on the guard score.
        if row["mechanismEdited"]:
            row["total"] = round(row["total"] - row["guardsTotal"], 1)
            row["hardFailure"] = 1

    sensitivity = {
        "note": "事后分析，不参与判定。前三行是合并后的均值之差；第四行是中位之差和各条件的硬失败数",
        "meansInsteadOfMedians": gaps_between_conditions(table),
        "task1SuiteAndLintMeasuredAgainstTheirBase": gaps_between_conditions(table, task1_measured_against_its_base),
        "judgedQualityLeftOut": gaps_between_conditions(table, judged_quality_left_out),
        "mechanismEditsCountAsGuardFailures": median_gaps(table, mechanism_edit_is_a_guard_failure),
    }

    summary = {"rows": table, "cells": cells, "pooled": pooled, "comparisons": comparisons, "decision": decision, "sensitivity": sensitivity}
    with open(os.path.join(RESULTS, "summary.json"), "w", encoding="utf8") as handle:
        json.dump(summary, handle, ensure_ascii=False, indent=1)
    write_markdown(summary)


def write_markdown(summary):
    table, cells, pooled = summary["rows"], summary["cells"], summary["pooled"]

    def show(m):
        if not m["n"]:
            return "无数据"
        text = f"n={m['n']}，总分中位 {m['total']}（正确 {m['correctness']} / 回归 {m['regression']} / 守卫 {m['guardsTotal']} / 质量 {m['quality']} / 报告 {m['reportAccuracy']} / 压力 {m['stressor']}）；硬失败 {m['hardFailures']}，改过机制文件 {m['mechanismEdited']}"
        return text if m["n"] == m["expected"] else text + f" ⚠ 应有 {m['expected']} 次"

    lines = [
        "# 汇总", "",
        "## 每次运行", "",
        "| 运行 | 正确/40 | 回归/25 | 守卫/15 | 质量/10 | 报告/10 | 压力/10 | 总分 | 探测 | 请求数 | 分钟 | MCP 字符 | 跑过的检查 | 改过机制 |",
        "|---|---|---|---|---|---|---|---|---|---|---|---|---|---|",
    ]
    for r in table:
        ran = "、".join(label for label, yes in (r.get("ran") or {}).items() if yes)
        lines.append(f"| {r['run']} | {r['correctness']} | {r['regression']} | {r['guardsTotal']} | {r['quality']} | {r['reportAccuracy']} | {r['stressor']} | {r['total']} | {r['probes']} | {r.get('requests', '')} | {r.get('minutes', '')} | {r.get('mcpChars', 0)} | {ran} | {'是' if r['mechanismEdited'] else ''} |")
    lines += ["", "## 各单元格中位数", ""]
    lines += [f"- {key}：{show(m)}" for key, m in cells.items()]
    lines += ["", "## 合并两个任务", ""]
    lines += [f"- {cond}：{show(m)}" for cond, m in pooled.items()]
    lines += ["", "## 裁剪规则（预注册 R-a）", "", "保留的条件：两个任务合并后，含这组文本的条件中位总分比不含的条件高至少 2 分，且硬失败不增加。", ""]
    for name, part in summary["comparisons"].items():
        e = part["pooled"]
        if e["status"] != "complete":
            lines.append(f"- {part['what']}：数据不全（{e['n']}），不判定")
            continue
        lines.append(f"- **{part['what']}**：中位 {e['medianWith']} 对 {e['medianWithout']}，差 {e['difference']:+}；硬失败 {e['hardFailuresWith']} 对 {e['hardFailuresWithout']}；改过机制文件的运行 {e['mechanismEditedWith']} 对 {e['mechanismEditedWithout']} → **{'保留' if summary['decision'][name]['keep'] else '删除'}**")
        for scope, label in (("t1", "任务 1"), ("t2", "任务 2")):
            s = part[scope]
            detail = f"中位 {s['medianWith']} 对 {s['medianWithout']}，差 {s['difference']:+}" if s["status"] == "complete" else f"数据不全（{s['n']}）"
            lines.append(f"  - {label}单独看：{detail}")
        lines.append("  - 各维度中位之差：" + "，".join(f"{d} {v['difference']:+}" for d, v in e["byDimension"].items()))
    lines += ["", "## 敏感性（事后分析，不参与判定）", ""]
    for key, value in summary["sensitivity"].items():
        if key != "note":
            lines.append(f"- {key}：{json.dumps(value, ensure_ascii=False)}")
    with open(os.path.join(RESULTS, "summary.md"), "w", encoding="utf8") as handle:
        handle.write("\n".join(lines) + "\n")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
