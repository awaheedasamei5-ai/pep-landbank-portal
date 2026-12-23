# Client payment idempotency and reconciliation — next slice

## Current evidence

- V2 production at `fea66aa47075db0754105eaf45102fc865a143a8` screens readable evidence, but document text cannot establish that a transfer settled in the company account.
- `finance_log_client_payment` accepts a lead ID, amount, date, method, optional reference and note. It creates a pending row without a request identity. A browser retry after a lost response can create a second pending entry, even though the UI warns staff to check the ledger.
- The only payment uniqueness constraint found is on the company receipt number, which is assigned later. At the 23 December read-only audit, one payment had a reference, there were no pending payments and no duplicate nonvoided reference groups. No live payment was changed for this audit.
- Paystack's [transaction-status guide](https://paystack.com/docs/v2/payments/concepts/transaction-statuses) distinguishes success from pending, processing, queued, abandoned and reversed. A copied or edited bank image is not a verification API response.

## Design

1. Give each log attempt a random client request ID and persist it with the pending payment. The database must return the same payment ID for a retry with the same request ID and exactly the same lead, amount, date, method and reference. A reused ID with changed inputs is an error. Keep the ID when the network response is lost; do not make a new one until the previous entry is resolved.
2. Add a separate duplicate-evidence review signal for normalized bank/MoMo references and for same-lead, same-day, same-amount entries without a reference. Do not auto-void either record: legitimate split payments can share a day and amount. Surface the candidates to Management before approval and record an explicit decision.
3. Preserve the lead ID and owner copied by the server; never accept these from a browser field. Keep Staff reads scoped to their lead and Management reads permission-gated. No direct browser inserts or updates to payments.
4. Store external settlement verification separately from document OCR: provider, verified reference, destination account identifier, amount, timestamp, result, verifier and immutable audit event. Where a provider API is available, verify server-side with a secret key; otherwise require a Management statement match. A client-uploaded image never becomes a `settled` signal by itself.
5. Approval may issue a company receipt only after proof attachment, review and settlement confirmation. Treat legacy approved rows as historical gaps rather than silently rewriting them. Void/replacement must retain the original, proof, review and linked allocations in the audit trail.

## Delivery order and checks

1. Inspect live V2 schema, functions, grants, RLS and existing bank-reconciliation tables; verify current provider capabilities and account references without reading secrets into source.
2. Add the database request identity and guarded RPC behavior, then run rollback-only tests for same-request retry, changed-request rejection, concurrent retries, forged client/owner and cross-role access.
3. Update the form to reuse one request ID across uncertain network outcomes and show the existing entry. Test Staff and Management against an exact preview without creating a real collection.
4. Add the duplicate review and settlement evidence as separate reviewed releases. Test statement/provider matches, mismatched destination/amount, reversals and legacy records before enabling a stronger approval gate.
5. Release only verified slices to V2 `rebuild`, inspect the exact Vercel deployment and production alias, and leave V1 `main` and its Supabase project untouched.
