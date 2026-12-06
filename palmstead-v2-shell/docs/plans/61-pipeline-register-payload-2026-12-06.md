# Pipeline register: smaller first load (6 December 2026)

## Change

Pipeline, Master Pipeline, and Company Leads used a full Lead row for register,
dashboard, Calls and Analytics, although none of those screens uses the full
private record. Even closed import/export controls caused the worksheet and PDF
engines to load on entry. Keep the columns needed for search, ownership,
cohort checks, filters, follow-ups, tags, call logging, engagement/finance
summaries, and negotiated one-click quotations. The register no longer requests
notes, KYC, addresses, archive metadata, or unused detail flags. It still
verifies each row's workspace and non-archived state, reads an exact count,
and preserves deterministic pagination, caching invalidation and display order.
Full details and canonical workbook reads are unchanged when deliberately opened.

ExcelJS, import planning/parser and quotation generation are loaded only by
file selection or the corresponding download action. Opening the Import panel
alone no longer downloads ExcelJS. No post, approval, storage, SMS, role policy,
or database changes are part of this release slice.

## Measured result

Production Webpack builds, original tree
`18261728bb3b35d81cc1e45dbd67a56cdc6ef80f` versus this candidate, in headless
Chromium with fictional roles/data. Each test starts with a cold browser
context and resource cache disabled by routing. Counts are uncompressed HTTP
response bodies, not transfer bytes. The three role routes preserved exact
lead cohorts, Engagement, real negotiated quotation PDFs, a complete
round-trip workbook including original notes, and a read-only import preview.

| Cold entry scenario | Register JSON, before → after | JS served before touching a download/file, before → after |
| --- | ---: | ---: |
| Staff / My Pipeline, 390px | 2,529 → 1,119 bytes | 3,330,722 → 1,970,277 bytes |
| Management / Master Pipeline, 1440px | 6,350 → 2,799 bytes | 3,330,722 → 1,970,277 bytes |
| Management / Company Leads, 1440px | 1,302 → 571 bytes | 3,352,703 → 1,992,268 bytes |

The mocked JSON was 56% smaller with the particular private-field lengths
in the fixtures; production field sizes and compression differ. Before the
change the 932,227-byte ExcelJS and 330,666-byte jsPDF chunks arrived on
entry, after it each arrived only at its corresponding action. These facts
explain avoidable first-load work; they don't establish real signed-in
latency or mobile bandwidth. This leaves the previous 250-row page size
alone. A 318-row register would require two serial reads today and one
at a 500-row limit, but higher limits increase individual response size.
Compare real signed-in cold/warm time, Supabase query latency and
compressed bytes before changing the tradeoff across all datasets.

## Reproduce

Build and serve a local production app using the fixture HTTP backend
environment; use `PALMSTEAD_PIPELINE_REGISTER_LEAN=1`,
`PALMSTEAD_PIPELINE_ACTOR=fixture-a` or `fixture-m`, and
`PALMSTEAD_PIPELINE_REGISTER_WORKSPACE=pipeline` or `company-leads` with
`tests/pipeline-workspace.browser.cjs`. Set
`PALMSTEAD_PIPELINE_REGISTER_BASELINE=1` on the original build. Set
`PALMSTEAD_PIPELINE_IMPORT_FIRST=1` for the separate cold workbook upload test.
Only loopback endpoints and fictional records may be used by the harness.
This check uses `pdftotext` to verify negotiated figures in the actual PDF.
