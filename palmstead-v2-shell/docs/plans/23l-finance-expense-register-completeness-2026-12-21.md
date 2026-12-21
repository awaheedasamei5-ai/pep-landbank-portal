# Complete legacy expense register

## Problem

The Accounting Expenses screen loads only the latest 300 direct expenses, then uses that same partial array for the Management approval queue, monthly category budget bars and the Analytics net position. Once there are more than 300 records, the numbers can silently understate spending and older pending items can disappear from the queue.

## V2 repair

Read direct expenses in deterministic, exact-count pages. Verify count, length and unique IDs; withhold the screen's figures if a page is incomplete or the source changes during reading. Avoid transferring inline receipt bytes in the register query. Show 30 register entries and 20 pending decisions per page while calculating existing budget and Analytics figures from the verified complete set. The safe client read is bounded at 5,000; beyond that it fails visibly and requires a server-filtered aggregate. Do not change expense approval, vault posting, or historical rows in this phase.

## Checks and release

Test a populated set past row 300 and failed/changed pages. Run typecheck and V2 CI, verify Management and Staff preview screens, merge only into `rebuild`, then reload production. V2 live direct expenses are read only during verification; no expense decision or receipt is created.

This follows the Accounting truth model in `16-accounting-management-system-2026-10-27.md` and [Supabase range pagination](https://supabase.com/docs/reference/javascript/range). A server-scoped aggregate and server-paginated register remain the high-volume design.
