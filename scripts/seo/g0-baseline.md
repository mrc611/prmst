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

Pending before release: lab interaction measurements (do not substitute TBT for INP), manual WebPageTest, and acceptance of the deployable candidate on staging. No change to production was made by either workflow.
