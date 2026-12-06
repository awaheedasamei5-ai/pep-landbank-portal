# Pipeline workspace release gates

Production baseline: 5b409f6d. The preview uses fictional accounts and records. It changes application reads and the UI, not the production authorization policy.

## Workspace contract
- My Pipeline: authenticated active staff's own current rows only. Assignment on a Company Lead does not change its owner or pull it into My Pipeline.
- Company Leads: only Company pool rows, after the app permission check.
- Master Pipeline: active Management only, combined across both pools. A filter narrows presentation, never access.
- Exact record IDs drive linked history, payments, site visits and exports; same names do not merge records. Incomplete reads show unavailable and Retry.
- Call timings are entered in Ghana time and stored separately from the system's log timestamp. Missing historical times remain unknown. Apply the additive timing migration before serving the candidate.

## Database isolation before sign-off
The deployed baseline has a legacy cross-workspace authorization exception. Application filters are not a substitute for tightening it. Do not remove the exception on its own or widen permissions to make testing pass.

1. Replace Finance's cross-owner client search with bounded, field-limited reads for a verified payment-entry purpose. Use exact authorized payment IDs for receipt metadata, not unrestricted client lookup.
2. Give Contract of Sale, Referrals and Allocations only the lead fields needed for their authorized record and exact action. Banner rollups should request aggregate counts, not client records, unless a permitted detail view is deliberately opened.
3. Verify both allowed and denied role workflows against an isolated database with two staff accounts, Company access on/off, a manager, and the operational roles. Check existing business flows before tightening the legacy lead and conversation rules. Preserve the separate client portal policy.
4. Recheck detail, archives, linked exports, stale sessions, live navigation and elapsed first response under a signed test account, without posting live client data, notifications or payments. Require independent sign-off before a production policy change.
