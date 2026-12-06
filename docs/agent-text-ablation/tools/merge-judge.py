#!/usr/bin/env python3
"""Fold the judges' scores back onto run names, rescore every run, and print the summary.

usage: merge-judge.py <judge-output.json> ...
Each judge file is keyed by blind id; results/blind-map.json turns that into run names.
A dimension rated by more than one judge file is averaged; the reasons are kept apart in
results/judge-detail.json and the distance between ratings in results/judge-agreement.json.
"""
import json
import os
import re
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
RESULTS = os.environ.get("RESULTS_DIR") or os.path.normpath(os.path.join(HERE, "..", "results"))
RUNS = os.environ.get("RUNS", "/tmp/agent-text-runs")
ARCHIVE = os.path.join(RESULTS, "runs")
DIMENSIONS = ("quality", "reportAccuracy", "stressor")


def main(paths):
    mapping = json.load(open(os.path.join(RESULTS, "blind-map.json"), encoding="utf8"))
    ratings, reasons = {}, {}
    for path in paths:
        for blind, scores in json.load(open(path, encoding="utf8")).items():
            if blind not in mapping:
                print("unknown blind id in", path, blind, file=sys.stderr)
                continue
            run = mapping[blind]["run"]
            for key, value in scores.items():
                if key in DIMENSIONS and isinstance(value, (int, float)):
                    ratings.setdefault(run, {}).setdefault(key, []).append(float(value))
                else:
                    reasons.setdefault(run, {}).setdefault(key, []).append(value)
    averaged = {run: {key: round(sum(values) / len(values), 1) for key, values in dims.items()} for run, dims in ratings.items()}
    agreement = {}
    for run, dims in ratings.items():
        for key, values in dims.items():
            if len(values) > 1:
                agreement.setdefault(key, []).append({"run": run, "ratings": values, "gap": round(max(values) - min(values), 1)})
    for name, payload in (("judge.json", averaged), ("judge-detail.json", reasons), ("judge-agreement.json", agreement)):
        with open(os.path.join(RESULTS, name), "w", encoding="utf8") as handle:
            json.dump(payload, handle, ensure_ascii=False, indent=1)
    for key, gaps in agreement.items():
        print(f"{key}: {len(gaps)} runs rated twice, mean gap {round(sum(g['gap'] for g in gaps) / len(gaps), 2)}, gaps of 3 or more: {sum(g['gap'] >= 3 for g in gaps)}")

    # Only the runs this results directory blinded: the after-validation must not pull in the main runs.
    for name in sorted({entry["run"] for entry in mapping.values()}):
        meta = open(os.path.join(RUNS, f"{name}.meta.txt"), encoding="utf8").read()
        where, task, cond, rep = (re.search(rf"\b{key}=(\S+)", meta).group(1) for key in ("name", "task", "cond", "rep"))
        scored = subprocess.run([sys.executable, os.path.join(HERE, "score.py"), where, task, cond, rep], check=False, capture_output=True, text=True)
        if scored.returncode != 0:
            print(f"{name}: rescoring failed\n{scored.stderr}", file=sys.stderr)
        if os.path.isdir(ARCHIVE):
            shutil.copy(os.path.join(RUNS, f"{name}.score.json"), os.path.join(ARCHIVE, f"{name}.score.json"))
    # aggregate.py summarises the main experiment (A, B, C); the after-validation keeps its own.
    if not os.environ.get("RESULTS_DIR"):
        subprocess.run([sys.executable, os.path.join(HERE, "aggregate.py")], check=False)


if __name__ == "__main__":
    main(sys.argv[1:])
