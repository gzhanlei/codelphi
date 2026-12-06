#!/usr/bin/env python3
"""Lay out the judges' work: which blind packets go together, and the prompt for each batch.

usage: judge-batches.py <round:1|2> <type:code-quality|report> [batch-size]

Every blind packet is judged by each round once. The two rounds cut the packets differently, so
no packet shares a batch with the same neighbours twice. Prompts are written with their
placeholders filled in; results/judge-plan.json records what each batch holds.
"""
import json
import os
import random
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
RESULTS = os.environ.get("RESULTS_DIR") or os.path.normpath(os.path.join(HERE, "..", "results"))


def main(round_, kind, size=6):
    round_, size = int(round_), int(size)
    mapping = json.load(open(os.path.join(RESULTS, "blind-map.json"), encoding="utf8"))
    ids = sorted(mapping)
    random.Random(f"agent-text-judge-{round_}-{kind}").shuffle(ids)
    batches = [ids[index:index + size] for index in range(0, len(ids), size)]
    template = open(os.path.join(HERE, f"judge-{kind}.PROMPT.md"), encoding="utf8").read()
    plan_path = os.path.join(RESULTS, "judge-plan.json")
    plan = json.load(open(plan_path, encoding="utf8")) if os.path.exists(plan_path) else {}
    prompt_dir = os.path.join(RESULTS, "judge-prompts")
    os.makedirs(prompt_dir, exist_ok=True)
    out_dir = os.path.join(RESULTS, "judge-raw")
    os.makedirs(out_dir, exist_ok=True)
    plan[f"{kind}-round{round_}"] = []
    for index, batch in enumerate(batches, start=1):
        label = f"round{round_}-{kind}-batch{index}"
        packet_root = os.path.join(RESULTS, "judge-batches", label)
        # The judge reads one directory per batch: symlinks keep the packets single-sourced.
        for blind in batch:
            os.makedirs(os.path.join(packet_root, blind), exist_ok=True)
            for kind_dir in ("code-quality", "report"):
                link = os.path.join(packet_root, blind, kind_dir)
                if not os.path.lexists(link):
                    os.symlink(os.path.join(RESULTS, "packets", blind, kind_dir), link)
        output = os.path.join(out_dir, f"{label}.json")
        prompt = template.replace("{PACKET_DIR}", packet_root).replace("{OUTPUT}", output)
        with open(os.path.join(prompt_dir, f"{label}.md"), "w", encoding="utf8") as handle:
            handle.write(prompt)
        plan[f"{kind}-round{round_}"].append({"label": label, "packets": batch, "output": output, "prompt": os.path.join(prompt_dir, f"{label}.md")})
        print(label, batch, output)
    with open(plan_path, "w", encoding="utf8") as handle:
        json.dump(plan, handle, ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main(*sys.argv[1:4])
