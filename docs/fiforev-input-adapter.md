# FIFORev input adapter (FRE 0.8a)

> **Status in Liquiplan 1.7.** This is the contributor’s record of the integration as it was proposed (FRE 0.8a), kept as written. The released app differs in a few places: the selector is called *Method* with the entries *Optimiser (MILP)*, *FIFORev (experimental)* and *Compare both (experimental)*; the headline of both methods is counted by one rule, with FIFORev’s own count in a row of its own; the rate scenarios are compared automatically when the optimiser runs alone; every text is in German and English; and processing days and transfer routes now count in the optimiser too, which is a change to its plans and is listed in the changelog. The current description is in the README under [Two calculation methods](../README.md#two-calculation-methods) and [The second method: FIFORev](../README.md#11-the-second-method-fiforev).

LiquiPlan v1 state is authoritative. The adapter does not mutate it or require
a second input form. The transient native input is generated from shared
`LP.core.prepare` data and stable bank/product IDs.

```js
const adapted = LP.fifoRevAdapter.adapt(liquiPlanState, options);
const nativeInput = LP.fifoRevAdapter.requireRunnable(adapted);
const { report, result } = LP.fifoRevAdapter.planFromState(liquiPlanState, options, notify);
```

The combined API runs inside the dedicated FIFORev worker. Options include
`rateScenario`, `rateShift` and `searchBudget`. Inspect the compatibility report;
`requireRunnable` rejects blocking conditions. A runnable input is not proof of
financial equivalence.

## Financial mapping

- Start date, horizon, monthly needs and user overrides come from the shared
  prepared state, cent-rounded into dated native overrides. Monthly recurring
  flows use the first of the month; dated one-offs retain modeled dates.
  Same-day receipts may be too late for mandatory debits under FIFORev's
  convention, unlike MILP's monthly netting.
- The current-account bank resolves from an explicit ID, an unambiguous recognised
  Home Bank label or a separate synthetic Bank0. Individual cap (including zero)
  overrides the enabled global fallback. Reference-bank routes, incoming/outgoing
  days, day convention, group ID/cap and processing delays are shared optional
  fields. Missing/cyclic references and inconsistent group caps are rejected.
  MILP shifts maturity to its monthly release bucket; FIFORev uses exact dated
  routes. Neither uses a public holiday calendar.
- Explicit final maturity proceeds take precedence. Existing holdings with known
  opening dates can calculate from their contractual term, including annual
  interest anniversaries. Without an opening date, both engines use the existing
  LiquiPlan remaining-month payout estimate (cent-rounded for FIFORev). No
  contractual opening date is invented. For a matured holding before snapshot,
  the adapter adds the known payout once to accessible savings and reports the
  assumption that opening savings did not already include it; an unknown payout
  blocks the conversion.
- Products respect enabled status, duration, min/max and payout convention.
  Shared payout modes include simple at maturity, annual payouts, annual
  compounding and quarterly compounding; partial quarters use simple prorating.
  MILP continues using its denomination. FIFORev does not use this denomination
  or a new product increment; its contractual sums remain in cents.
- Savings credit frequency/date and access delay can be supplied. FIFORev
  accrues daily and honours dated access and notice; MILP uses pooled monthly
  accrual and does not enforce each access date separately. Legacy missing
  credit date uses the disclosed provisional annual assumption in FIFORev;
  missing weekly anchor uses snapshot date. The demo has such a legacy anchor.
- The optional internal `rateCalendar` holds monthly annual percentages per
  product or savings account copied from shared scenario projections. New fixed
  contracts lock the projected rate in the opening month; savings accrue at the
  current rate. Existing contractual payouts remain independent.
- The shared buffer maps to the native standing Bank0 reserve. Weekly funding
  checkpoints are not equivalent to MILP's monthly safety lead. Bank exposure
  bases differ as explained in [the engine document](fiforev-engine.md).

## Unsupported features

FIFORev rejects enabled tax, pinned placements, a maximum new-tranche count,
unlimited optimisation and variable monthly liquidity floors instead of silently
ignoring them. Other invalid/unsupported native inputs also fail validation.
The comparison uses bounded optimisation; original MILP-only unlimited
optimisation remains available. Some extended financial cases cannot be exported
to the existing formula-based spreadsheets; detailed result JSON is available.

The compatibility report intentionally sets `equivalentAssumptions: false`.
Do not infer a benchmark winner from native headline runway without reviewing the
common audit and comparing equivalent constraints.

## Tests

`scripts/check-fiforev-adapter.mjs` checks the unchanged demo translation,
rate-calendar behaviour, blocking conditions, denomination isolation and native
execution. `scripts/check-fre-financial.mjs` covers the shared payout/routing
changes. Both are called by `scripts/check-fre.mjs`.
