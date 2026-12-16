# FRE 0.8a — final verified contract consolidation

> **Status in Liquiplan 1.7.** This is the contributor’s record of the integration as it was proposed (FRE 0.8a), kept as written. The released app differs in a few places: the selector is called *Method* with the entries *Optimiser (MILP)*, *FIFORev (experimental)* and *Compare both (experimental)*; the headline of both methods is counted by one rule, with FIFORev’s own count in a row of its own; the rate scenarios are compared automatically when the optimiser runs alone; every text is in German and English; and processing days and transfer routes now count in the optimiser too, which is a change to its plans and is listed in the changelog. The check counts below are those of the proposal; the current ones are in `scripts/check.mjs`. The current description is in the README under [Two calculation methods](../README.md#two-calculation-methods) and [The second method: FIFORev](../README.md#11-the-second-method-fiforev).

Cumulative revision of FRE 0.8 (FIFORev v35.3 maintenance fix). MILP, the shared financial core, presets, result projection and export format are unchanged. This is a calculation change, not a display-only aggregation.

## Consolidation

- Retain accepted weekly merges if the shared work budget expires. Run a second, bounded consolidation pass after all allocation, idle-investment, checkpoint and cap-repair phases, before the independent output replay. The final pass is restricted to matching product, source, rate, instruction, opening, maturity, settlement and payout conditions. It consumes no more than 24 full-horizon replay equivalents from the existing global budget.
- Primary reverse allocation already aims for target payout plus one cent, as in v34.5; its exact-funding fallback remains when the extra cent is infeasible. Record the assigned payout target separately from the principal and actual posted payout. When combining terminal contracts with known target contributions and a common destination, require at least their sum plus one cent. For unknown target contributions or intermediate legs, preserve the original posted proceeds rather than guessing how much is surplus.
- Start with the combined principal. If needed, reverse-calculate a minimal additional principal, respecting the original product bounds. A single bounded final-pass top-up may also preserve the original posted proceeds if losing a cent would cause a later funding gap. Do not resize unrelated placements in the final pass. If the combined contract cannot pass replay, retain the original contracts. The final pass does not tolerate any increased funding/checkpoint/reserve gap or reduced runway. The earlier pass retains its bounded rounding allowance only for already-unfunded requirements and existing reserve deficits, not for new missed withdrawals or checkpoints.
- Final accounting, bank/group checks and the shared search budget remain in force. The earlier known Home Bank overflow warning remains reported.

## Verified unchanged 120-month Demo Scenario

The three 3-month Bank A placements on 2027-04-22, each EUR 1,490.69 at 2.50%, become one EUR 4,472.07 placement, with EUR 4,500.02 posted maturity proceeds against EUR 4,500.00 assigned funding. The combined maturity amount is one cent below the sum of the three separately rounded payouts (EUR 4,500.03), but still above the pooled funding target by two cents. Actual withdrawals and funding checkpoints remain covered where previously funded. The main UI and exports use the verified merged contracts.

FRE 0.8: 47 new deposits, 53 months native runway, EUR 4,244.20 interest through the native runway. FRE 0.8a: 37 new deposits, 53 months, EUR 4,244.20 interest through the runway, zero reconciliation difference. Native whole-horizon realized interest is EUR 4,249.61; do not confuse it with the report's interest through the runway. Two same-date groups remain separate (Bank A: 2 contracts, Bank C: 3 contracts) because a one-cent reduction in their payout would cause a one-cent shortfall at month 53 and the bounded top-up does not pass the full replay. No claim that all groups can always be merged. Direct benchmark ~6.1 s, actual browser run ~7.7 s in the test environment. The final pass used 24 full-horizon replays, within the shared budget.

Regression: 86 browser checks (46 integration, 23 rate comparison, 17 full-demo UI); 6 original FIFORev reference cases; 18 bank model, 30 adapter, 6 output projection and 11 financial checks; dedicated full-demo consolidation, worker/budget and future maturity overflow performance checks. External ECharts/HiGHS and longer standalone benchmarks remain outstanding; existing fairness limitations remain. No UI layout change beyond the compact stage name for the final consolidation.

## PR preparation (15 December 2026)

This is the retained FRE 0.8a checkpoint. The discontinued FRE 0.9 experiment
has not been applied. The cumulative source overlay was reconstructed against
the supplied `FIFORev-engine` archive at commit
`697ed1e7aae375f55bee05e81e7520147b16da4f`. The built HTML matched the user-tested
FRE 0.8a standalone file byte for byte:

```
SHA-256 dee642fd45554a941a08676c2505a671a28c97829f30cb4760adcd02d8a12077
1,155,557 bytes
```

All targeted Node suites passed again: 18 bank model checks, 30 adapter checks,
6 native reference cases, 11 shared financial checks, 6 output projection
checks, and the isolated worker/adaptive-precision, full demo, final contract
consolidation and future-overflow checks. The demo has 37 new contracts, 53
native funded months and zero reconciliation difference, with 51 shared
audit-funded months recorded in earlier testing. The Home Bank cap warning
remains; the common and native runway are not identical measures.

The 86 browser assertions above are the earlier recorded FRE 0.8a results, not
a fresh browser run. This preparation environment had Playwright but no working
browser binary, so the newly added `scripts/check-fre.mjs` runner could not
complete its offline browser phase here. Full live CDN/HiGHS regression,
cross-browser rendering, and full common account-level verification are
outstanding. Do not treat the proposal as a fully verified release or change
the regression baseline to hide differences.

Application source, compiled bytes, demo/preset source, release version and
existing golden MILP baseline are preserved. Only review documentation and the
test entry point were added/cleaned up during PR preparation. Historical preview
documents are superseded by the current engine and adapter documentation.
