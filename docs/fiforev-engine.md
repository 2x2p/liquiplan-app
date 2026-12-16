# FIFORev integration — FRE 0.8a

> **Status in Liquiplan 1.7.** This is the contributor’s record of the integration as it was proposed (FRE 0.8a), kept as written. The released app differs in a few places: the selector is called *Method* with the entries *Optimiser (MILP)*, *FIFORev (experimental)* and *Compare both (experimental)*; the headline of both methods is counted by one rule, with FIFORev’s own count in a row of its own; the rate scenarios are compared automatically when the optimiser runs alone; every text is in German and English; and processing days and transfer routes now count in the optimiser too, which is a change to its plans and is listed in the changelog. The current description is in the README under [Two calculation methods](../README.md#two-calculation-methods) and [The second method: FIFORev](../README.md#11-the-second-method-fiforev).

This document describes the proposed integration of FIFORev v35.3 into LiquiPlan 1.6.
FRE 0.8a is the tested integration revision, not a new LiquiPlan release number.
The experimental FRE 0.9 month-end floor changes are deliberately excluded.

## Using the feature

Load an existing plan or the unchanged Demo Scenario. Before **Optimise**, choose
**LiquiPlan MILP** (default), **FIFORev v35.3**, or **Compare (test)**.
For comparison, choose sequential or concurrent execution. Sequential execution
avoids competing engine workloads. Rate-scenario comparison is optional and off
by default. The shared progress modal is an observer, supports cancellation,
and marks each engine's calculation complete separately from result preparation.

After a run, the selected engine is identified in the main report. In comparison
mode, change the result picker to switch between completed outputs without
recalculation. Engine diagnostics are collapsed by default. The regular KPI,
ladder, chart, waterfall, action and scenario views are used, not a second app.
**Export / Import → Export result (JSON)** exports the prepared results;
the editable plan JSON is separate. Both may contain private financial data.

FIFORev actions retain actual instruction dates. A **withdrawal** is an external
payment from Bank0 that leaves the plan permanently, not a savings drawdown.
A **transfer** is an internal movement (including accessible-savings funding);
a **placement** opens a fixed-term deposit. Top-ups and closures are distinct.
Action rows are coloured, and the JSON retains debit, settlement, opening and
funding-link metadata. The table does not invent different transfer or placement
dates if the instructions occur on the same day.

## Architecture

- LiquiPlan's original state is the single source of user-facing financial
  inputs. The workers receive structured-cloned snapshots. The original
  scenario catalogue and MILP denomination remain unchanged.
- `src/solver/fiforev-adapter.js` maps that state to the transient native dated
  input and produces a compatibility report; see [Input adapter](fiforev-input-adapter.md).
- `src/solver/fiforev.js` implements the native reverse-funding, FIFO cash-bucket
  heuristic in integer cents. The computation is isolated in a dedicated worker:
  the shared core and FIFORev bundle are loaded, not MILP solvers or UI.
- `src/app/views/fiforev-comparison.js` orchestrates jobs, cancellation, optional
  rate scenarios, and result selection. The progress modal receives status only.
- `src/app/views/fiforev-result.js` prepares verified native outputs for the common
  views. FIFORev contracts are not re-simulated as monthly MILP placements.
  In-transit funds, locked principal and liquid cash are separate. Every monthly
  waterfall is reconciled; unpaid obligations are separate from physical cash.
- The existing one-file build and HTML export preserve the separate script blocks.
  There are no new production third-party dependencies.

## Search and cap handling

The engine works backwards from dated funding targets, then executes a chronological
ledger replay. Thursday investment instructions use weekly availability slots;
urgent funding can use exact dates. Withdrawals remain dated. Public holidays are
not modelled. Funded runway has priority over additional interest.

Contractual calculations and accounting retain integer-cent precision. Optional
interest ranking uses a volume-dependent 1–100-cent comparison threshold. Candidate
replays share a deterministic ledger-day budget with per-phase cutoffs. The bounded
search retains its verified incumbent and exposes limits and warnings. It does not
prove global optimality.

The individual **Home Bank cap is a non-blocking redistribution target**.
A profitable future contractual payout is not rejected merely because its eventual
arrival could push Home Bank above its cap. Redistribution uses funds only after
they are actually available, through configured references where appropriate.
Other bank and group checks remain in force. If there is no feasible destination
with headroom, surplus remains in an account and the excess is reported, not lost
or silently hidden. No bank cap is represented as an instruction to destroy funds.
Historical/unavoidable excesses and unresolved warnings remain visible.

The original FRE 0.8a standing-reserve behaviour is retained. It counts eligible
immediately available same-bank savings as well as Bank0 settled current-account
cash; it does not count in-transit or delayed-access balances. Withdrawal coverage
has priority, so reserve exceptions are not counted as missed withdrawals.

## Final contract consolidation

FRE 0.8a adds a second bounded pass after allocation, idle-investment, funding
checkpoint and cap-repair phases. It combines matching source, product, rate,
instruction, opening, maturity, settlement and payout conditions only when an
independent ledger replay accepts the change. It uses no more than 24 full-horizon
replay equivalents from the existing global budget.

Primary allocation targets a one-cent payout surplus where feasible, retaining
an exact-funding fallback. The final pass pools explicitly recorded target
contributions and aims for their sum plus EUR 0.01; unknown contributions or
intermediate legs preserve original posted proceeds. A minimal principal top-up
can be tried within product bounds. No new funding/checkpoint/reserve gap, lower
runway or worse verified exposure may result. Unsafe merges remain separate.

In the unchanged 120-month demo, three Bank A 3-month placements on 2027-04-22
of EUR 1,490.69 each at 2.50% become **one EUR 4,472.07 contract**. Its posted
maturity is EUR 4,500.02, against pooled obligations of EUR 4,500.00. The original
three separately rounded payouts total EUR 4,500.03. Two other candidate groups
remain separate because merging would cause a funding shortfall.

## Comparison limitations

MILP uses a monthly placement grid, pooled monthly liquidity, a safety lead and
fixed-term principal exposure. FIFORev uses dated settlement/access, total bank
exposure and its standing-reserve rules. These are not identical financial
constraints. The common monthly audit is not one independent common daily ledger.
Compare common funded months first, then interest through the same funded period,
and actual constraint warnings. Native runway and audited runway are different
metrics. Neither solver is declared the winner. See the input adapter's compatibility
report for unsupported features and assumptions.

The existing MILP-only path remains the default. Shared payout, routing, credit
and group-cap handling has changed, so the complete live HiGHS baseline needs
independent maintainer verification before merge. The original golden baseline is
not regenerated merely to make tests pass. FIFORev-specific decision explanations,
spreadsheet formulas for extended cases and in-app handbook updates are still
outstanding. Calculation-result JSON is the supported detailed interchange.

## Reproducible checks

Run `node scripts/check-fre.mjs` after installing Playwright and Chromium as
described in the script. Use `--native-only` for the network-free Node checks alone.
The offline browser suite executes real workers and exercises the UI using chart
test doubles. Run the existing full `node scripts/check.mjs` with CDN access as
well, and review live HiGHS, actual ECharts rendering, responsive layouts and
cross-browser results before merging. See [FRE 0.8a validation](fre-0.8a.md)
for recorded results and outstanding checks.
