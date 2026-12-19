# G0: baseline and paired comparison

- Public baseline: [GitHub Actions #50525532567](https://github.com/mrc611/prmst/actions/runs/50525532567), Chrome 158.0.8127.88, Ubuntu 24.04 runner, five mobile runs per route, direct connection.
- G0 comparison: [GitHub Actions #50526620552](https://github.com/mrc611/prmst/actions/runs/50526620552), both builds served from the same loopback origin on the same runner, five mobile runs per build and route. This is a controlled fixture, not a public staging deployment or WebPageTest.
- Release HTML SHA-256 for both builds: `d64b4fc3d0cd61031a2b5d9459d253172480c4f16e48959049b0a953f0ae0cca`. Initial inline JS: 550,128 bytes (gzip -9), unchanged in the fixture.

| Case | LCP | CLS | TBT | Requests before LCP |
| --- | ---: | ---: | ---: | ---: |
| Public `/` | 11,138 ms | 0 | 10,435.5 ms | 8 |
| Public `/#product/ps-001-01` | 14,269 ms | 0.157979 | 0 ms | 14 |
| Paired `/`, before | 10,422.86 ms | 0.000069 | 16,847.5 ms | 8 |
| Paired `/`, G0 | 10,421.82 ms | 0.000069 | 16,229 ms | 8 |
| Paired `/#product/ps-001-01`, before | 13,357.57 ms | 0.158537 | 0 ms | 12 |
| Paired `/#product/ps-001-01`, G0 | 13,282.41 ms | 0.158537 | 0 ms | 12 |

No new render-blocking requests. The G0 no-regression gate passed; existing absolute overruns remain. Small differences are not evidence of a speed improvement. Public and loopback values are not directly comparable.

Local visual gate: 42/42 passed, 41 exact matches, maximum difference 0.0024%. Both builds used the same software-rasterization setting in the screenshot browser, with WebGL enabled. Media: 360 cards, 2,626 references, 582 unique WebP files, 23,065,648 bytes on both sides. Per-slot bytes are identical. All alias endpoints served WebP with ETags in the local Go fixture. Chrome smoke test verified upgrading the worker, loading a new alias offline, and restoring the legacy catalog after rollback.

Full loopback stage: recompiled the frozen production Go sources, added only the G0 media handler and artifacts, and tested against a new PostgreSQL database with the release migrations. Both builds passed `/readyz`; the candidate matched the HTML checksum and served all 582 images with the correct bytes and ETags (including `304` revalidation). The legacy path and the revised service-worker scope also passed. No production database was copied.

Paired Event Timing on the full Go stage (five mobile sessions per case, 4G/CPU ×4): catalog 336 → 192 ms and product 168 → 184 ms. Reverse-order diagnostic: catalog 120 → 192 ms and product 144 → 152 ms. Candidate medians are within 200 ms, but the product did not pass the agreed G0 no-regression gate in either run. The catalog difference changes sign; the baseline itself moved by 216 ms between runs. The slow event detail is dominated by input delay or frame presentation, not handler time. The A/A repeatability check (same baseline binary twice) gave catalog 128 → 120 ms and product 144 → 144 ms. A third, network-instrumented pair gave catalog 120 → 120 ms and product 152 → 128 ms; no photo transfer overlapped the slowest interaction in any of its sessions. The mixed local results do not establish a pass or a photo-network cause. The predeclared [hosted confirmation](https://github.com/mrc611/prmst/actions/runs/50530475348) used 15 sessions per build and scenario (three blocks of five, before/after/after/before/before/after), the same loopback origin and Chrome 158, and the unchanged no-regression threshold. It passed: catalog **88 → 88 ms**, product **80 → 72 ms**. These are lab interaction latencies, not field INP.

Manual WebPageTest baseline: Singapore, iPhone 15 profile, Chrome 152, 4G (9 Mbps / 170 ms RTT). [Home](https://public.catchpoint.com/UI/Entry/WPTITP/ARSF-D-E-B2AEoSejfXWMGYAAA-N): LCP 10.094 s / CLS 0 / TBT 192 ms / TTFB 1.816 s. [Product PS-001-01](https://public.catchpoint.com/UI/Entry/WPTITP/ARSF-D-E-B2AEoSdjfXWMGYAAA-N): LCP 13.432 s / CLS 0.175 / TBT 0 / TTFB 2.643 s. Both reports displayed the intended URLs, including the product fragment. These are external baseline measurements, not candidate measurements; the G0 stage is loopback-only.

The owner accepted G0 on the local staging build on 20 December 2026. This is stage acceptance only. The tested artifact still needs a release PR isolated from unrelated repository changes before any production deployment. No change to production was made by either workflow.
