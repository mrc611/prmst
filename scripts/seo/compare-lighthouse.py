#!/usr/bin/env python3
"""Compare two LHCI collections. Each case must have five valid mobile runs."""

import argparse
import json
import math
from pathlib import Path
from statistics import median
import sys
from urllib.parse import urlsplit


def metrics(audits):
    result = {}
    for name, audit_id in (("lcp_ms", "largest-contentful-paint"), ("cls", "cumulative-layout-shift"), ("tbt_ms", "total-blocking-time")):
        value = audits[audit_id]["numericValue"]
        if not math.isfinite(value) or value < 0:
            raise ValueError(f"Invalid {audit_id} result")
        result[name] = value
    lcp_ts = audits["metrics"]["details"]["items"][0]["observedLargestContentfulPaintTs"]
    network = audits["network-requests"]["details"]
    network_ts = network["debugData"]["networkStartTimeTs"]
    if not math.isfinite(lcp_ts) or not math.isfinite(network_ts) or lcp_ts < network_ts:
        raise ValueError("Invalid observed LCP/network timestamps")
    result["requests_before_lcp"] = sum(
        row.get("rendererStartTime") is not None
        and row["rendererStartTime"] * 1000 + network_ts < lcp_ts
        and urlsplit(row["url"]).scheme in {"http", "https"}
        for row in network["items"]
    )
    return result


def load(directory, product):
    cases = {"home": [], "product": []}
    blocking = {case: set() for case in cases}
    profiles = set()
    for file in sorted(directory.glob("lhr-*.json")):
        report = json.loads(file.read_text(encoding="utf-8"))
        requested = urlsplit(report["requestedUrl"])
        route = requested.path + ("#" + requested.fragment if requested.fragment else "")
        if route not in {"/", product}:
            raise ValueError(f"Unexpected route {route} in {file}")
        end = urlsplit(report.get("finalDisplayedUrl") or report["finalUrl"])
        if (requested.netloc, requested.path, requested.fragment) != (end.netloc, end.path, end.fragment):
            raise ValueError(f"Navigation did not finish on {route}: {file}")
        if report.get("runtimeError"):
            raise ValueError(f"Lighthouse runtime error in {file}")
        settings = report["configSettings"]
        if settings["formFactor"] != "mobile":
            raise ValueError(f"Not a mobile report: {file}")
        profiles.add(json.dumps([report["lighthouseVersion"], report["environment"]["hostUserAgent"], *[settings[k] for k in ("formFactor", "throttlingMethod", "throttling", "screenEmulation")]], sort_keys=True))
        case = "home" if route == "/" else "product"
        audits = report["audits"]
        cases[case].append(metrics(audits))
        audit = audits.get("render-blocking-insight") or audits["render-blocking-resources"]
        if audit.get("scoreDisplayMode") == "notApplicable":
            continue
        for row in audit["details"]["items"]:
            url = urlsplit(row["url"])
            if (url.scheme, url.netloc) == (requested.scheme, requested.netloc):
                blocking[case].add(url.path + ("?" + url.query if url.query else ""))
            else:
                blocking[case].add(row["url"])
    if len(profiles) != 1 or any(len(rows) != 5 for rows in cases.values()):
        raise ValueError(f"Expected one Lighthouse profile and five results per route in {directory}")
    return {case: {k: median(row[k] for row in rows) for k in rows[0]} for case, rows in cases.items()}, blocking, profiles


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("before", type=Path, help="baseline .lighthouseci directory")
    parser.add_argument("after", type=Path, help="candidate .lighthouseci directory")
    parser.add_argument("--before-product", default="/#product/ps-001-01")
    parser.add_argument("--after-product", default="/#product/ps-001-01")
    parser.add_argument("--stage", choices=("G0",), help="G0 only: block any regression instead of blocking existing absolute-budget overruns")
    args = parser.parse_args()
    before, before_blocking, before_profile = load(args.before, args.before_product)
    after, after_blocking, after_profile = load(args.after, args.after_product)
    if before_profile != after_profile:
        raise ValueError("Baseline and candidate Lighthouse/browser profiles differ")
    report = {}
    for case, result in after.items():
        limits = {"lcp_ms": 2500, "cls": 0.05, "tbt_ms": 300}
        new_blocking = sorted(after_blocking[case] - before_blocking[case])
        absolute_overruns = sorted(k for k, limit in limits.items() if result[k] > limit)
        regressions = sorted(k for k in limits if result[k] > before[case][k])
        common_pass = result["requests_before_lcp"] <= before[case]["requests_before_lcp"] and not new_blocking
        route_pass = not regressions if args.stage == "G0" else not absolute_overruns and result["lcp_ms"] <= before[case]["lcp_ms"] * 1.05
        report[case] = {
            "before": before[case], "after": result, "new_render_blocking": new_blocking,
            "absolute_overruns": absolute_overruns, "regressions": regressions,
            "gate": "G0: no regression" if args.stage == "G0" else "standard",
            "pass": common_pass and route_pass,
        }
    print(json.dumps(report, indent=2))
    return 0 if all(case["pass"] for case in report.values()) else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError, TypeError, KeyError, IndexError) as error:
        sys.exit(f"Lighthouse gate failed: {error}")
