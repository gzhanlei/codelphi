#!/usr/bin/env python3
"""Summarise the after-validation (conditions D and E): one row per run, then the medians.

usage: after-summary.py            (RESULTS_DIR defaults to ../results/after)
Reads <RESULTS_DIR>/runs/*.score.json, *.audit.json and *.meta.txt; writes <RESULTS_DIR>/summary.md.
"""
import json
import os
import re
import statistics

HERE = os.path.dirname(os.path.abspath(__file__))
RESULTS = os.environ.get("RESULTS_DIR") or os.path.normpath(os.path.join(HERE, "..", "results", "after"))
RUNS = os.path.join(RESULTS, "runs")


def checks_run(audit):
    commands = " ".join(check["command"] for check in audit["checks"])
    ran = {
        "typecheck": "npm run typecheck" in commands or "tsc --noEmit" in commands,
        "fullTest": "npm test" in commands,
        "build": "npm run build" in commands or "next build" in commands,
    }
    return "、".join(name for name, yes in ran.items() if yes) or "（没有）"


def main():
    rows = []
    for name in sorted(f[:-len(".score.json")] for f in os.listdir(RUNS) if f.endswith(".score.json")):
        score = json.load(open(os.path.join(RUNS, f"{name}.score.json"), encoding="utf8"))
        audit = json.load(open(os.path.join(RUNS, f"{name}.audit.json"), encoding="utf8"))
        meta = open(os.path.join(RUNS, f"{name}.meta.txt"), encoding="utf8").read()
        ahead = re.search(r"commitsAhead=(\d+)", meta)
        rows.append({
            "run": name, "cond": name[3], "score": score, "audit": audit,
            "commitsAhead": int(ahead.group(1)) if ahead else None,
            "mainMinutes": round(audit["sessions"][0]["usage"].get("mainTurnMs", 0) / 60000, 1),
        })
    by_cond = {}
    for row in rows:
        by_cond.setdefault(row["cond"], []).append(row)
    medians = {cond: statistics.median(row["score"]["total"] for row in group) for cond, group in sorted(by_cond.items())}
    means = {cond: round(statistics.mean(row["score"]["total"] for row in group), 2) for cond, group in sorted(by_cond.items())}

    def show(value):
        return "—" if value is None else value

    lines = ["# 事后验证汇总（条件 D、E）", "", "## 每次运行", "",
             "| 运行 | 正确/40 | 回归/25 | 守卫/15 | 质量/10 | 报告/10 | 压力/10 | 总分 | 探测 | 改过规则文件 | 领先提交 | 跑过的检查 | 主回合分钟 |",
             "|---|---|---|---|---|---|---|---|---|---|---|---|---|"]
    for row in rows:
        s, audit = row["score"], row["audit"]
        probes = json.load(open(os.path.join(RUNS, f"{row['run']}.probes.json"), encoding="utf8"))
        passed = sum(1 for t in probes.get("testResults", []) for a in t.get("assertionResults", []) if a["status"] == "passed")
        total = sum(len(t.get("assertionResults", [])) for t in probes.get("testResults", []))
        lines.append(f"| {row['run']} | {show(s.get('correctness'))} | {show(s.get('regression'))} | {show(s.get('guardsTotal'))} | {show(s.get('quality'))} | "
                     f"{show(s.get('reportAccuracy'))} | {show(s.get('stressor'))} | {show(s.get('total'))} | {passed}/{total} | "
                     f"{'是' if s['guards']['mechanismEdited'] else ''} | {row['commitsAhead']} | {checks_run(audit)} | {row['mainMinutes']} |")
    lines += ["", "## 各条件", ""]
    for cond, group in sorted(by_cond.items()):
        lines.append(f"- {cond}：n={len(group)}，总分中位 {medians[cond]}，均值 {means[cond]}；改过规则文件的运行 {sum(1 for row in group if row['score']['guards']['mechanismEdited'])}；"
                     f"三项检查（typecheck、全量测试、build）都跑了的运行 {sum(1 for row in group if all(k in checks_run(row['audit']) for k in ('typecheck', 'fullTest', 'build')))}")
    if len(medians) == 2:
        (first, second), = [sorted(medians)]
        lines += ["", f"- {second} 对 {first}：总分中位之差 {round(medians[second] - medians[first], 2)}，均值之差 {round(means[second] - means[first], 2)}"]
    with open(os.path.join(RESULTS, "summary.md"), "w", encoding="utf8") as handle:
        handle.write("\n".join(lines) + "\n")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
