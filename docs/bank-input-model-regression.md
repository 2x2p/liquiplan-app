# Bank input model — regression and performance report

## Scope

Baseline: the original LiquiPlan source archive. Candidate: cumulative BIM 0.3 plus BIM 0.4 diagnostics, expanded tests, and an English/German warning for the unconstrained naive comparison strategy. No FIFORev code, solver budgets, financial assumptions, demo data, or strategy calculation logic changed in BIM 0.4.

## Regression results

- `node build.mjs`: passed, 89 source files.
- `node scripts/check-bank-model.mjs ../original`: 20 checks passed (18 without an original checkout).
- Actual original inputs compared for all three legacy presets, all their supported rate scenarios, global cap on/off, both native-semi and explicit integer encodings: model rows/columns and cash/naive baseline simulations identical.
- English/German dictionary key parity: 836 keys.
- Targeted offline Chromium smoke test using the same browser-side `bankUiSmoke` function from `scripts/check-bank-ui.mjs`: 13/13 passed. Tested splash import, catalogue and holdings exports, merge, cancellation and orphan protection, roundtrip, shared wizard/drawer hierarchy and German labels. Wizard layout had zero horizontal overflow at 360, 768 and 1440 px. Both languages render the new comparison warning.
- Full upstream browser suite: blocked in this test environment because Node's global Playwright package and external CDN libraries (including HiGHS) are unavailable. Offline Chromium tests used direct HTML content, not file navigation. No claim is made that the full handbook, self-test, browser solver or CDN-dependent rendering suite passed.

## Legacy embedded solver parity

Each preset solved with its own original and candidate inputs and the same default rate scenario. Independent simulation verified each result. Runway is counted in months (zero-based Tstar + 1). Digests use the upstream FNV-1a placement hash.

| Preset | Runway | Interest to runway | Placements | Original digest | BIM digest |
|---|---:|---:|---:|---|---|
| G | 33 | EUR 2,032.72 | 23 | 157431cc | 157431cc |
| Rate trap | 33 | EUR 2,032.72 | 23 | 157431cc | 157431cc |
| Retirement | 188 | EUR 59,449.48 | 98 | c0fac28f | c0fac28f |

Retirement's fallback placement digest is not the HiGHS golden digest. `scripts/baseline.json` remains unchanged.

## Demo Scenario performance

The default benchmark is a sequential, single-scenario run of the embedded solver with the usual arithmetic-work budgets, unlimited search off. The following wall times are from one run on the test machine and are not guarantees of speed on another machine or inside the browser.

| Scenario | Seconds | Runway (months) | Interest to runway | Placements | Verified | Grid |
|---|---:|---:|---:|---:|---|---|
| Original G | 14.21 | 33 | EUR 2,032.72 | 23 | yes | full |
| BIM G | 13.69 | 33 | EUR 2,032.72 | 23 | yes | full |
| Demo, configured caps | 10.69 | 52 | EUR 5,014.47 | 25 | yes | embedded grid 3 plus event exceptions |
| Demo, no caps (diagnostic) | 11.15 | 52 | EUR 5,051.30 | 33 | yes | full |

An additional full-grid embedded diagnostic (with caps) verified a 52-month result, EUR 5,043.32 interest, 25 placements, digest e741ed61. It uses the same embedded LP arithmetic but bypasses only the usual embedded-grid selection for diagnosis; no production solver setting is changed. The measured result does not reproduce the browser's reported slowdown. Its wall time is not directly comparable because it ran alongside other regression processes. The UI also solves additional interest-rate scenarios, whereas the benchmark measures one chosen scenario. HiGHS was not available and its LP candidate choices or integer feasibility queries may change the work required.

### Why MILP can become more expensive

The objective-bearing MILP runs in LiquiPlan's own embedded branch-and-bound backend even if HiGHS is loaded. HiGHS can supply LP answers and separate integer feasibility queries. Each integer candidate search has an arithmetic-work budget, not a fixed wall-clock deadline; retries with newly discovered cap rows and additional rate scenarios can add more searches.

At the LP bound, a full monthly-grid illustrative model (all eligible placement months and all cap rows, before candidate reduction and lazy row generation) has these dimensions:

| Scenario | Candidate placements | Rows | Columns |
|---|---:|---:|---:|
| G | 363 | 33 | 396 |
| Demo, caps | 468 | 260 | 520 |
| Demo, no caps | 468 | 52 | 520 |

This is a structural measure, not the actual MILP candidate count or proof of a performance regression. The longer runway produces more placement opportunities despite fewer products. Individual and fallback bank limits add exposure constraints across months. The embedded fallback normally coarsens the placement grid when H × K > 700 and caps are enabled; with a non-embedded LP backend it does not apply that grid rule. No constraints were removed from the shipped demo.

## Comparison caveat

The existing naive strategy deliberately maximizes the highest offered interest rate without enforcing bank exposure limits. Under the demo it produces EUR 41,000 open fixed-term principal at Bank B in the first month (EUR 40,000 limit). Its result is therefore not an admissible cap-constrained competitor. BIM 0.4 adds an explicit warning when caps are enabled, in both comparison sections and languages, without altering the benchmark. The existing exposure definition remains open fixed-term principal; existing and pinned commitments retain their original treatment. No per-bank cash routing or deposit guarantee model is introduced in this contribution.

## Outstanding independent validation

Run the upstream full browser/HiGHS suite in its documented environment; record the new demo baseline only with actual HiGHS results. The embedded diagnostics do not substitute for it. The BIM 0.4 standalone was also accepted in user browser testing; no regressions or performance loss were observed. The final candidate retains the same calculation logic.

## Final contribution check

The approved BIM 0.4 build was reconstructed byte-for-byte before release cleanup. The final candidate updates documentation, handbook guidance and the formatting of JSON dialog helpers; solver, verifier, input model and example values are unchanged. The final build passed all 20 model checks against the original checkout, all 13 offline Chromium smoke checks, and wizard overflow checks at 360, 768 and 1440 px. The upstream changelog check and JavaScript syntax checks passed. The published build has `state: null` in its embedded-state block. Full CDN-dependent browser/HiGHS validation remains outstanding; no golden baseline was rewritten.
