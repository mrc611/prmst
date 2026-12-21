# Stage A — public routes, independent of the old `main` build

Current baseline: live G0 binary `f0fd12270dd4f04f880fcba4df92bf80263ad19198bac91cf4570adea0c0f04e`. Treat changes to that binary as a new baseline. Do not deploy this PR with `deploy/store.sh deploy`: `main` predates the running storefront. Stage A does not include prerender, sitemaps, consent changes, brand copy or stage B.

| Legacy link | Canonical A destination | Compatibility |
| --- | --- | --- |
| `/#home` | `/` | Browser `replaceState` |
| `/#catalog` | `/catalog` | Browser `replaceState` |
| `/#catalog/mill?q=PS-001` | `/catalog/mill?q=PS-001` | Browser `replaceState`, query preserved |
| `/#product/ps-001-01` | `/catalog/mill/ps-001-01` | Category resolved from the existing catalog, then `replaceState` |
| `/#legal/offer` | `/legal/offer` | Browser `replaceState` |
| `/#about` | `/about` | Browser `replaceState` |
| `/#select/ps-001-01` | Product URL with the selection panel opened | Existing selector compatibility |
| `/#account/ps-001-01?section=compare` | Same hash URL | Cabinet remains separate |
| `/catalog/mill/` | `/catalog/mill` | Real server HTTP 301, query preserved |

HTTP does not receive a fragment; a server HTTP 301 on a `#...` URL is not possible. Migrating the legacy fragment does not add a history entry or reload the page. Page rendering and GSAP/WebGL timings are untouched. New route cache is isolated from existing G0 media caches and private endpoints. Unknown categories, mismatched models and invalid legal documents return 404.

## Actual source changes and reproducibility

`scripts/seo/stage-a/frontend.patch` carries only Stage A changes, never workspace CSS or unrelated customer work. Review the patch against the frozen frontend (not the project’s older default branch). Verify its original touched files against `frontend-base.sha256` before applying the zero-context diff. `store_routes.go.txt` is the reviewed handler to embed as `cmd/api/store_routes.go`; `.txt` prevents it from entering the old package by accident.

```sh
shasum -a 256 -c /path/to/PR/scripts/seo/stage-a/frontend-base.sha256
git apply --unidiff-zero /path/to/PR/scripts/seo/stage-a/frontend.patch
python3 /path/to/PR/scripts/seo/stage-a/prepare-release.py \
  /path/to/frozen-g0 /path/to/rebuilt/index.html site-client/store/pwa/sw.js /path/to/new-overlay
(cd /path/to/new-overlay && shasum -a 256 -c SHA256SUMS)
```

Build HTML with the existing locked Vite setup and staged assets; don't change toolchain, bundler configuration, links to fonts or CSS. Recovered sources rebuilt the exact tested artifact, SHA-256 `b59efc198a71b6ef47b7a635f844b4047fb7ab75aa579283afd6f54cc3fd26f4`. Preparation verifies G0 inputs, this HTML, and the staged worker (`0e049b18220e326c1bcbfd52681090175a5af02a08b737debfb145618c7c8f56`). It emits four files plus checksum manifest, does not access production, and does not alter the G0 source tree.

## Gates

- Direct route check: 378 URLs including `/about`; invalids return 404. Chrome retained cabinet links, Back/Forward, filters, pagination and scroll without another document navigation. Direct product route and its first image reloaded offline after an online visit.
- Browser screenshots: final 42/42, max diff 0.0041%; CSS byte-identical. Started JS: 550,128 → 551,100 gzip bytes (delta 972). No new JS dependencies.
- [Hosted Lighthouse standard gate](https://github.com/mrc611/prmst/actions/runs/50653473804) is red because of baseline absolute overruns. Owner approved the A-only allowance on 21 December 2026: pre-existing overruns and +972 gzip bytes, not new regressions. Same-runner comparison: home LCP +0.13% (within the already specified 5%), product LCP practically unchanged, no new blocking requests, requests to LCP 8 → 8 and 12 → 12, CLS unchanged, TBT decreased on both scenarios. The A-only relative comparison passed. Do not apply this allowance to later stages.
- Pending: candidate interactions, Linux assembly and stage acceptance. Do not deploy as part of this PR. Recheck public G0 SHA and capacity before any activation; save a rollback copy of **G0**, not only its predecessor. No DB migration is needed. Rollback returns the preceding executable/worker without redirecting canonical paths back to fragments.