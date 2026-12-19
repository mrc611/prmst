#!/usr/bin/env python3
"""Compare scripted Event Timing results. This is not field INP."""

import argparse
import json
import math
from pathlib import Path
from statistics import median
import sys


def load(path):
    data = json.loads(path.read_text(encoding="utf-8"))
    result = {}
    for scenario, taps in (("catalog", 5), ("product", 3)):
        values = data[scenario]
        if len(values) != 5:
            raise ValueError(f"Expected five {scenario} runs")
        for value in values:
            if value["observed_interactions"] < taps or not math.isfinite(value["lab_inp_ms"]) or value["lab_inp_ms"] < 16:
                raise ValueError(f"Invalid measurement of {scenario} in {path}")
        result[scenario] = median(value["lab_inp_ms"] for value in values)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("before", type=Path)
    parser.add_argument("after", type=Path)
    parser.add_argument("--stage", choices=["G0"])
    args = parser.parse_args()
    before, after = load(args.before), load(args.after)
    report = {}
    for scenario in before:
        relative = after[scenario] <= before[scenario]
        within_absolute = after[scenario] <= 200
        report[scenario] = {
            "before_lab_inp_ms": before[scenario], "after_lab_inp_ms": after[scenario],
            "within_200_ms": within_absolute,
            "pass": relative if args.stage == "G0" else within_absolute,
        }
    print(json.dumps(report, indent=2))
    return 0 if all(item["pass"] for item in report.values()) else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError, TypeError, KeyError) as error:
        sys.exit(f"Interaction gate failed: {error}")
