# Sales cost coverage and direct daily-report PDF — 3 December 2026

## Current behavior and correction

The Pipeline, Company Leads and Master Pipeline reports share `salesReportData`, `salesReportModel`, the report screen and PDF. They currently show only attributed visit cost. An attended visit without allocation can mean an actual is pending approval, Management approved zero actual cost, or an approved positive actual failed to allocate. Those are different states and must never be shown as the same GHS 0. Read approved daily forms and the per-visit allocation ledger, reuse the Site Visit cost-state classifier, and count only confirmed attended visits in the selected date and lead cohort. Carry the counts into staff and client details and the selected-section PDF. Keep personal and company lead pools isolated by the report's existing lead scope and RLS.

The twice-daily Management SMS currently links to a dashboard page that redirects to sign-in. Management asked for a direct, printable PDF. The link is a bearer capability: 256 random bits, SHA-256 hash stored in a private RLS table, 90-day expiry, Management revocation by report, and a recipient-active-role check at every open. SMS contains no client details. No bearer token is logged or stored in plaintext. The public PDF route calls a token-validating Supabase Edge Function; only that function reads the private report snapshot with its server key. The Next route renders the existing branded PDF inline with `no-store` and `no-referrer` headers. The Management dashboard retains signed-in access to saved snapshots after an SMS link expires.

## Release order and checks

1. Run report model tests, typecheck, complete Next production build and visual PDF checks. Check personal/company cohort and the four cost states.
2. Apply the private link migration to V2; verify staff/anonymous direct table denial and Management-only revocation with rollback-only checks.
3. Deploy the read-only token lookup Edge Function and verify invalid/expired/revoked links fail. Deploy the app preview and verify Management and Staff report PDFs, mobile layout, and a valid temporary PDF link without sending an SMS.
4. Merge only to `rebuild`, verify exact READY V2 production and both roles. Deploy the SMS worker last, so no automatic message can contain a link to a route that is not live. Do not send a test SMS to a real recipient. Verify its deployed source and the next natural run's status when one occurs.

The first rollout changes future SMS only. Historical SMS links remain dashboard links. A copied bearer URL remains usable by whoever has it until expiry or revocation; this is the unavoidable tradeoff of one-tap access without sign-in.
