# Accounting reconciliation — implementation plan

## Match correction phase — 12 December 2026

The verified CSV intake is live on V2. The source file, parsed rows and checksum
are consistent; the QA bank vault and statement were removed after role and
download checks. The old browser import overloads have been revoked. The next
boundary is the accuracy of the link between a bank row and a posted book row.

The current match RPC writes the selected book-line ID directly onto the bank
row. It has no correction action or durable decision history. Its candidate
query also offers a book row whose journal was subsequently reversed. ERPNext's
bank reconciliation flow treats clearance as separate from posting and requires
the bank and book difference to be explained; Odoo likewise supports undoing a
reconciliation so it can be corrected. Palmstead must keep the earlier decision
visible rather than deleting or silently overwriting it.

1. Add an append-only match-event table with statement line, book line, action,
   actor, server timestamp and a required reason for corrections. Backfill an
   event for any existing match using its stored actor and time. Ordinary
   Finance readers may read events; only guarded server functions may write.
2. Replace the match RPC so it checks the same bank vault, signed amount and
   permitted date window under row locks, rejects a reversed journal or a
   journal that itself reverses another, and records the match event atomically.
   Candidate suggestions apply the same reversal rule. A bank row can still be
   linked to only one active book row.
3. Add a guarded unmatch RPC for Management or Finance Head. It requires a
   specific written reason, locks the bank row, clears the active link and
   appends an unmatch event with the former book-line ID. A Finance Operator
   may match but cannot undo. Repeated or stale corrections fail visibly.
4. In the statement detail, show the active match, a correction action and
   the dated decision trail. Keep correction controls out of the Staff view.
   Use a compact list and dialog that work in mobile and dark theme.
5. Verify the migration in a rolled-back V2 transaction with a synthetic
   vault, statement and ledger row; exercise exact match, duplicate match,
   reversed journal, Staff/Operator denial, correction and rematch. Check
   local type/build, exact preview, Management and Staff screens, then release
   through `rebuild` only. Do not leave QA financial rows behind.

Closing and the PDF are the following phase. A close must require a verified
source, no unresolved rows or active reversed matches, opening-plus-movement
arithmetic, and a distinct reviewer or an explicit Management exception.
Its report must label book versus statement balances, show uncleared book
entries and every match/correction event, and include reviewer/time/source
checksum before anyone can call a period reconciled.

## Current V2 boundary (11 December 2026)

The live V2 vault ledger has `finance_vaults`, immutable `finance_vault_journals`, and balanced `finance_vault_lines`. The guarded `finance_list_vault_balances()` RPC reports book balances. There are currently **zero vaults, journals, lines, and active finance-role assignments**. No statement, imported bank transaction, bank matching, or period-close table exists. Client collections and legacy expenses have not been migrated into this ledger; neither may be assumed to be bank cash. V1 has no recoverable bank-reconciliation feature to port.

## Research and reuse

ERPNext and Odoo distinguish a bank statement line from a posted payment/journal and require a match before calling it reconciled. A statement import does not itself post a payment. The existing Palmstead vault ledger is the code foundation; the ERPNext and Odoo screens are workflow references, not sources to paste into this Next.js/Supabase app. UI uses the existing shadcn dashboard's register, detail, status and action patterns, with a separate Reconciliation layer in Company spending.

Sources: [ERPNext bank reconciliation](https://docs.frappe.io/erpnext/bank-reconciliation), [ERPNext bank transactions](https://docs.frappe.io/erpnext/bank-transaction), [Odoo bank reconciliation](https://www.odoo.com/documentation/19.0/applications/finance/accounting/bank/reconciliation.html), [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security).

## Truth model and invariants

1. The book balance is derived only from posted vault lines. It is not the statement balance or a guarantee that the bank cleared a movement.
2. A statement batch identifies exactly one bank vault, currency, account ending, source reference, covered period, opening balance, closing balance, import actor and immutable original-file path. Never infer these from a payment note.
3. Each statement line has a date, signed amount, bank reference, description, stable row number, source-batch ID and fingerprint. A repeated batch or repeated line cannot be silently imported again. Suspected duplicates go to review, not auto-discard.
4. A match links a statement line to a posted vault line for the **same vault**, sign and exact amount, with matching actor/time. Transfers need separate clearance on each bank side. A statement line is never matched to another staff/client's ledger row by a name guess.
5. One-to-many bank aggregation and split settlements must be modeled as allocations whose exact sum is checked in a later phase. The first release offers one-to-one manual matches only and labels unmatched rows honestly.
6. Import, candidate suggestion, matching and sign-off do not create a new payment or change a vault balance. Genuine missing entries require the existing guarded posting workflow with a separate approval and evidence.
7. A reversal/correction preserves the old match and its event history. Closed statements cannot be edited; reopening requires a privileged reason and an audit event.
8. Closing checks opening + signed statement lines = closing; no duplicate active matches; every statement line resolved by match or named exception; and journal-side uncleared entries are shown as timing differences. The screen never presents a zero discrepancy if it has no statement.

## Database and API phases

### Phase A — statement intake

- `finance_bank_statements`: UUID, `vault_id`, source reference, period dates, opening/closing numeric(18,2), status (`draft`, `ready`, `reconciled`), source-file path, source checksum, imported/reviewed/closed actor and timestamps, revision.
- `finance_bank_statement_lines`: UUID, statement ID, source row, posted date, reference, narrative, signed amount numeric(18,2), fingerprint, import timestamp. Unique within the batch on row number/fingerprint. Imported lines are immutable; corrections create a superseding batch and leave the prior one audit-visible.
- Private Storage bucket for PDF/CSV source statements. Upload path is bound to statement/vault and access is limited to active Management and assigned Finance readers. File type and size are checked both before upload and at the server boundary. No public receipt link or embedded bank account numbers.
- RPC performs atomic batch/line creation after validating current auth identity, active vault of kind `bank`, currency `GHS`, dates, sum, duplicate source reference/checksum and each row. It does not post a vault journal. Idempotency prevents double import.

### Phase B — matching

- `finance_bank_matches`: active and voided match rows, statement line ID, vault line ID, actor/time, note, void actor/time/reason. Unique partial indexes prevent two active matches on either side. A guarded transaction locks both source rows in stable order, checks account, direction, amount, status, duplicate/reversed state and expected revision, then appends the match.
- Candidate query filters same bank vault, exact signed amount, date window and reference. It scores suggestions but never auto-confirms. A candidate's client/vendor/request association is displayed from the posted journal, not inferred from bank text.
- Unmatch is a recorded correction with reason, never a delete. One-to-many allocations require a separate reviewed extension; the one-to-one screen must say when a combined bank line cannot be matched yet.

### Phase C — close and reporting

- Statement close checks opening/closing arithmetic and every unresolved line/exception. A second authorized reviewer signs off when staffing permits; any Management override requires a reason and is explicit in the report.
- Cash and reconciliation reports separate book balance, statement closing, outstanding deposits/withdrawals, unmatched statement lines, and exceptions. Date basis and filters appear in the PDF, with statement source, match references, actors and timestamps. General staff cannot read bank statements or these PDFs.
- A later CSV import mapper can support different bank headings, but the normalized preview must show every row and reject ambiguous debit/credit columns before save.

## Roles, security and failure behavior

- Management and scoped Finance head/operator may import or match as assigned; an auditor may read without changing. Staff and anonymous access are denied in RLS and RPCs, including direct table calls and Storage paths. Creator cannot approve their own reconciliation without an explicit, audited Management exception.
- Privileged RPCs use `auth.uid()` against active `profiles` and effective `finance_role_assignments`, fixed `search_path`, exact grants and narrow operations. Exposed tables have RLS; direct financial writes are revoked. Browser buttons mirror server permissions but are not the authority.
- Reads and exports fail visibly when any source is missing or capped. No UI silently substitutes zero. Network or timeout errors leave an import in an inspectable state; retries use the same idempotency key and never duplicate statement lines.
- Logs store IDs and outcomes, not raw statement bytes, full account numbers or private customer details.

## Page architecture

- **Management Accounting overview:** separate book-cash and reconciliation-status strip. Empty vault state links to vault setup. Unreconciled never looks like reconciled cash.
- **Bank & cash vaults:** account list, book balance, source movements, and an entry to `Reconciliation` for bank accounts. Cash vaults will later use count sheets, not bank statements.
- **Reconciliation register:** filter by account, period, state and discrepancy; show import status, unresolved count and last review. No giant form on the dashboard.
- **Statement detail:** bank lines beside same-account posted vault-line candidates; match/unmatch action, source document, audit trail, discrepancy and sign-off. Mobile stacks the line list and candidate detail, with a stable Back link.
- **Staff Accounting:** this bank layer is absent unless a scoped Finance role is assigned; personal requests and expenses remain accessible. No company balance leaks through previews, charts, exports or URL changes.

## Acceptance gates

1. Migration validation on an isolated transaction: empty state, exact-match, wrong vault/sign/amount denial, duplicate import and retry, concurrent duplicate match, reversed journal, role denial, immutable original, correction audit, missing source proof.
2. UI: Management can inspect and import a synthetic statement on a preview; Staff and anonymous cannot see or call it. Mobile light/dark has no page overflow. The synthetic batch and objects are cleaned up and counts checked.
3. Financial: statement sum matches closing; one internal transfer requires separate bank-side clearances; no action changes book balance or fabricates a client payment.
4. Release only after exact preview build, role checks, V2 database read-back and production alias verification. V1 `main` and its Supabase project remain untouched.

## Delivery sequence

Phase A intake and private evidence → Phase B guarded one-to-one matching → Phase C reconciliation close and PDF → multi-allocation, statement-CSV mapping, cash-count sheets and bank-feed automation. Do not label the programme complete after Phase A.

## Staging continuation — private source CSV (11 December 2026)

Vercel rejected a V2 production deployment of the already merged reconciliation slice with `api-deployments-free-per-day` (HTTP 402). Production still serves the earlier source commit. The user directed continued development in an isolated staging directory until the deployment limit resets. The local staging branch is `codex/accounting-reconciliation-evidence`, based on `rebuild` at `65a6b8df`; it does not push to `main` or trigger V2 production.

This next source-only change retains each new bank CSV in a private, CSV-only, 500 KB Storage bucket and records its object path with the statement. Upload is limited to active Management or assigned Finance reconcilers under their own UUID path. Authorized treasury readers can retrieve a linked source; a linked file has no update or delete policy. Failed imports attempt to remove their unlinked upload. Existing imports without a source path remain visible and are explicitly marked as lacking archived evidence.

The browser computes the SHA-256 and parses the rows. The database validates the rows, period, arithmetic and object existence, but it cannot independently compare stored CSV bytes with parsed rows or the submitted digest. This is an **audit limitation**: do not present the stored file as bank-authenticated or tamper-proof. Before reconciliation close/sign-off, add server-side source parsing and hash verification, or an equivalent trusted import service, then test altered-file and altered-row attempts. Do not import a real bank file or apply this migration until the code and role tests have passed. The new migration must be applied to V2 before the new UI is released.

Release queue: finish local type/build and storage/RPC denial tests; apply the additive source-storage migration to V2; validate Management and Staff on an exact V2 preview when deployments are available; merge the reviewed branch into `rebuild`; inspect its exact READY deployment and hard-reload the production alias; then apply the separate final migration revoking the legacy importer and test that old calls are denied. The two-stage database sequence keeps the currently deployed import working until the new UI is live. No V1 files or database changes are part of this work.

Staging checks: the additive migration ran successfully inside a V2 transaction that was rolled back. In that transaction, active Management returned `can_import=true` and Staff returned `can_import=false`; a subsequent read confirmed the bucket and column were absent. Targeted Biome lint on the changed screen passed with no errors. A full TypeScript check did not pass because the reused local dependency folder lacks `pdfjs-dist`, `pdf-lib` and `tesseract.js`; reported errors were in unchanged PDF/OCR files. The computer ran out of disk space during a clean dependency install, so a full build and browser verification remain open. No migration was applied, no real bank file was uploaded, and no V2 production release was made for this staged extension.

## Verified source import continuation — 12 December 2026

The additive private-source migration is now applied on V2. The exact private-source preview build is READY, and Management and Staff access screens were checked there. A rollback-only live database fixture proved the new importer links a source object, rejects duplicates and Staff access, and leaves the vault book untouched. It did not contain real Storage file bytes. The current V2 production alias serves the earlier bank reconciliation slice; the private-source PR remains a draft.

The next code change replaces browser-supplied rows and hash with a Supabase Edge Function. It verifies the user's Supabase access token, checks the effective Finance role, downloads the uploaded private CSV under that user's Storage access, parses its exact bytes and computes SHA-256 on the server. It calls a service-role-only database importer that independently checks the actor, active bank vault, source ownership, row bounds, dates and arithmetic. The browser's parsed preview is advisory; it is never accepted as the import payload. A failed or uncertain browser response checks the statement register by the unique source path before removing an orphan upload. Supabase provides the service credential to Edge Functions; the Vercel project has no service credential and does not need one for this import.

Rollout order: apply the additive `20261212080000_finance_bank_verified_import.sql` V2 migration; deploy the JWT-protected `finance-bank-import` Edge Function; build the exact new branch preview; test denied Staff and anonymous calls, malformed source, successful synthetic file upload/import/download, duplicate and role denial, and unchanged book balance; merge to `rebuild` and verify production alias; **then** apply `20261211233000_finance_bank_source_required.sql` to revoke both old browser-callable import functions. Do not revoke either old RPC before production serves the new function. This still is not bank authentication or reconciliation sign-off: it proves the stored bytes and imported rows agree, not that the bank issued the file.

Current checks: V2 migration applied and read back (`authenticated` cannot execute; `service_role` can). The JWT-protected Edge Function is ACTIVE. A rollback-only V2 database check rejected an ordinary Staff actor and a Management import with no stored source. Seven isolated parser/function tests passed, including source-byte hash and row derivation while ignoring forged browser rows. The exact V2 feature-branch cloud build is READY at commit `b193260637ce4b17d2f8ae9c06716cadc855dec1`. A real Storage upload/import/download remains unverified because V2 has no bank vault and browser access was unavailable; neither the PR nor the old-import revocation is released to production yet.



