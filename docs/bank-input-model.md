# Bank input model — development checkpoint 0.3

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

The setup wizard and analysis drawer now share one bank/product editor. In the wizard, Banks & products precedes ongoing deposits. Each bank and product can be collapsed independently; bank names and caps are entered once. Products have optional labels and inherit the selected bank ID. Display sorting does not reorder solver inputs. Existing holdings select a bank by ID, and contractual terms are independent of current offers. The global fallback cap can also be edited in the wizard. Legacy parked offers can be explicitly restored. Removal is blocked for banks referenced by products, holdings or parked records, and for products referenced by pinned placements. Full JSON includes the bank records and product labels. Bank and product duplication and removal use distinct action labels. Duplicating a bank copies its product definitions, not its holdings. Removing a bank with holdings or pinned placements is blocked.

## Separate JSON datasets

All JSON actions are available from the Export / Import menu, including on the initial splash screen and during Setup. The wizard no longer has a separate JSON chapter.

- Complete plan: existing full-state format, including planning settings, catalogue and holdings. Legacy LiquiPlan plans remain readable.
- Bank catalogue (`liquiplan-bank-catalogue`, version 1): bank records, active and parked product definitions; no cash, existing contracts or planning settings. Export one bank with its products, or export all banks. The global fallback cap stays in the complete plan, not the catalogue.
- Import banks — update / add: update matching IDs, add new IDs, and retain absent records. Reject conflicting names or IDs, and confirm renaming. Replace all: replace the catalogue only, after confirmation; reject missing references to holdings or pins. Legacy rates files may be imported into the catalogue with explicit confirmation; the overnight interest rate is not imported.
- Holdings (`liquiplan-holdings`, version 1): opening balances, savings settings, contractual holdings, parked balances and deposits, with bank ID/name references. Import matching bank definitions first; holdings import replaces the holdings after confirmation, without changing planning settings or product rates.

The Demo Scenario is a fictional example with five banks, nine products, three existing deposits, mixed individual and fallback caps, recurring income, an expense and anticipated rate events. The numerical legacy example G remains available to regression tests, with fictional bank labels, but is no longer a selectable preset. The rate-trap fixture remains based on the legacy numerical example. The demo has no recorded HiGHS golden digest yet; the browser test harness continues to check the established fixtures and verifies the new demo when run.

## Tests

`node build.mjs`

`node scripts/check-bank-model.mjs`

To additionally compare the original model and cash simulator against an unmodified checkout:

`node scripts/check-bank-model.mjs /path/to/original-checkout`

These tests check migration, cap precedence (including zero), aggregate exposure, the lazy cap checks, independent verification, contractual rates, stable IDs and regression equivalence for built-in presets. They do not replace the repository's full browser/solver test suite.

## Subsequent work before upstream submission

- Record the new demo’s solver baseline after a full HiGHS regression run.
- Review constraint semantics for all comparison strategies, and run full browser and solver regression tests.

This checkpoint is intended for development on the bank-input-model branch, not yet as an upstream pull request. The additional FIFORev strategy (reverse-computed need from a FIFO bucket) belongs to a later, separate contribution.
