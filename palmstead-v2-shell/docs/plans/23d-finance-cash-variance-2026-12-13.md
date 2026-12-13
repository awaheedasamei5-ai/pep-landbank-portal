# V2 Accounting: investigate physical cash differences

## Scope and accounting boundary

A signed physical cash count with a nonzero difference automatically opens a variance case. The signed count and its denominator evidence remain unchanged. A case is an investigation record, not a journal entry and not permission to change the book cash balance. ERPNext's [Journal Entry](https://docs.frappe.io/erpnext/journal-entry) and [Immutable Ledger](https://docs.frappe.io/erpnext/immutable-ledger-in-erpnext) guidance distinguish an investigated difference from a balanced, approved posting and retain corrections as traceable entries. Palmstead will not classify a shortage as an expense or an overage as income without a separate, approved adjustment workflow.

## Rules

1. The database creates one case when a count first becomes **signed** with a nonzero difference. Voided and unsigned counts never create cases. The case references the original count and its vault.
2. The cash custodian and treasury roles may read their permitted cases and add timestamped investigation notes. Other Staff cannot see a case or its events, even by guessing an ID. Direct table writes are denied.
3. A Management user or Finance Head who did not make the original count may close a case only by linking a **later signed count of the same vault with zero difference** and entering a specific reason. This proves a later physical/book agreement; it does not erase the earlier difference. The new count must have a different counter from the closer.
4. A case and its events are append-only except for the explicit one-way close transition. The server records the closing actor and time. Repeated requests cannot create duplicate cases or close a resolved case again. No case RPC posts a journal or sends SMS.
5. The register has an open queue and date/vault filters. The detail page shows the original counted/book/variance amounts, full timestamped notes and the linked balancing count. A scoped PDF preserves the investigation and audit history.

## Verification

Use rollback-only V2 fixtures to check signed-difference case creation, no case for zero/voided count, staff isolation, custodian evidence, independent close, wrong-vault/unsigned/earlier/still-different successor rejection, duplicate close, immutable evidence and no ledger movement. Inspect Management and Staff preview including mobile layout, then merge only to V2 `rebuild` and verify the exact production deployment.

