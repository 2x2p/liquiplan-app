# Bank input model

This change introduces independent bank records in the existing LiquiPlan state. It does not add a calculation strategy or change the monthly cash-flow model.

## State format and migration

The existing state version (`v: 1`) remains readable. Bank records are stored in `banks`, each with a unique string `id`, a unique string `name` and an optional numeric `cap` (euros). Products and existing holdings reference the bank through `bankId`; the legacy `bank` display field is synchronized from the bank record. The existing overnight account can reference `tgBankId`. Existing records without IDs are associated by their exact bank name, including the empty legacy name. Distinct names are never guessed to be the same institution. Products and holdings retain their original ordering, amounts and rates. Existing holding contracts are not derived from current offers. Stable IDs are persisted in the full JSON state.

Example (excerpt, not a complete plan):

```json
{
  "banks": [
    {"id": "bank-1", "name": "Bank A", "cap": 75000},
    {"id": "bank-2", "name": "Bank B"}
  ],
  "bankCap": {"on": true, "cap": 100000},
  "products": [
    {"id": "p1", "bankId": "bank-1", "bank": "Bank A", "term": 12, "rate": 3, "min": 1000, "max": 0, "conv": "simple", "on": true}
  ]
}
```

## Cap precedence

1. A defined, finite, nonnegative individual cap overrides the global limit, whether higher or lower.
2. An omitted or null individual cap inherits a valid, enabled global cap.
3. Otherwise the bank has no cap.

An explicit zero is a cap of zero, not an unlimited marker. This deliberately aligns the optimizer and verifier for zero-cap inputs; the earlier optimizer treated a global zero as disabled, while verification did not. The optimiser and verifier retain the existing exposure definition: principal of open fixed-term deposits, accounting for existing and pinned commitments, with restrictions on additional placements rather than forced liquidation. No new treatment of pooled overnight balances, accrued interest or protection groups is introduced. Existing comparison baselines (including the deliberately naive benchmark) retain their original behavior and should not be interpreted as cap-compliant plans without verification.

## User interface

The setup wizard and analysis drawer now share one bank/product editor. In the wizard, Banks & products precedes ongoing deposits. Each bank and product can be collapsed independently; bank names and caps are entered once. Products have optional labels and inherit the selected bank ID. Display sorting does not reorder solver inputs. Existing holdings select a bank by ID, and contractual terms are independent of current offers. The global fallback cap can also be edited in the wizard. Legacy parked offers can be explicitly restored. Removal is blocked for banks referenced by active or parked holdings, the overnight account or pinned placements; unreferenced products are removed with their bank after confirmation. Product removal is blocked if a holding or pin references it. Full JSON includes the bank records and product labels. Bank and product duplication and removal use distinct action labels. Duplicating a bank copies its product definitions, not its holdings. Removing a bank with holdings or pinned placements is blocked.

## Separate JSON datasets

All JSON actions are available from the Export / Import menu, including on the initial splash screen and during Setup. The wizard no longer has a separate JSON chapter.

- Complete plan: existing full-state format, including planning settings, catalogue and holdings. Legacy LiquiPlan plans remain readable.
- Bank catalogue (`liquiplan-bank-catalogue`, version 1): bank records, active and parked product definitions; no cash, existing contracts or planning settings. Export one bank with its products, or export all banks. The global fallback cap stays in the complete plan, not the catalogue.
- Import banks — update / add: update matching IDs, add new IDs, and retain absent records. Reject conflicting names or IDs, and confirm renaming. Replace all: replace the catalogue only, after confirmation; reject missing references to holdings or pins. Legacy rates files may be imported into the catalogue with explicit confirmation; the overnight interest rate is not imported.
- Holdings (`liquiplan-holdings`, version 1): opening balances, savings settings, contractual holdings, parked balances and deposits, with bank ID/name references. Import matching bank definitions first; holdings import replaces the holdings after confirmation, without changing planning settings or product rates.

The Demo Scenario is a fictional example with five banks, nine products, three existing deposits, mixed individual and fallback caps, recurring income, an expense and anticipated rate events. The numerical legacy example G remains available to regression tests, with fictional bank labels, but is no longer a selectable preset. The rate-trap fixture remains based on the legacy numerical example. The demo has no recorded HiGHS golden digest yet; the browser test harness continues to check the established fixtures and verifies the new demo when run. The comparison cards and rate-scenario table explicitly warn when the naive benchmark is not constrained by configured bank caps. This warning does not change benchmark placements or scores.

## Tests

`node build.mjs`

`node scripts/check-bank-model.mjs`

To additionally compare the original model and cash simulator against an unmodified checkout:

`node scripts/check-bank-model.mjs /path/to/original-checkout`

These tests check migration, cap precedence (including zero), aggregate exposure, the lazy cap checks, independent verification, contractual rates, stable IDs and regression equivalence for built-in presets. The optional original-checkout test compares actual original preset inputs across all supported rate scenarios, with and without global caps, in both solver model encodings. The catalogue/holdings roundtrip also compares the prepared model and both baseline simulators. The upstream `scripts/check.mjs` now invokes the dependency-free model checks and a browser-side bank UI smoke test before its existing browser tests. These checks do not replace the repository's full browser/solver test suite.

## Reproducible performance diagnostics

`node scripts/benchmark-bank-model.mjs --original=/path/to/original-checkout`

This runs the actual embedded LP and branch-and-bound solver for legacy G and the demo (as supplied and with caps removed as a diagnostic only). It records wall time, arithmetic-work clock, solver calls, model sizes, plan digest, interest, runway, and independent verification. Use `--preset=ruhestand` or `--preset=zinsfalle` for other presets. `--trace` also emits per-call diagnostics. `--full-grid` is an explicit diagnostic that uses a separate instance of the same embedded LP backend to disable embedded-only grid thinning; it is not a HiGHS run. Each variant is a fresh solver context. See [regression and performance results](bank-input-model-regression.md).

## Limitations and follow-up checks

- Run the complete upstream browser suite with its Node Playwright and CDN dependencies. Record a HiGHS baseline for the demo only after a successful run. Do not overwrite the original HiGHS golden results using fallback output.
- The comparison warning is intentionally informational; the naive benchmark is not a bank-cap-constrained optimiser. If strict comparability is desired in a future contribution, define that strategy separately.

The contribution is limited to the input model and the corresponding existing-engine cap handling. It introduces no additional calculation strategy.

## Privacy and sharing

The new Demo Scenario is synthetic. The original numerical regression fixtures are retained for numerical parity, with fictional bank labels; they are legacy data from the supplied upstream checkout, not newly generated scenarios. No personal plan export is included. Catalogue exports use an explicit field allowlist and exclude cash and existing contracts. User-entered bank names and product labels are not anonymised automatically. Holdings JSON, full-plan JSON, spreadsheets and HTML downloaded from inside the app can contain private financial information. The build output from `node build.mjs` contains no user-entered state. Existing third-party CDN dependencies are unchanged.

