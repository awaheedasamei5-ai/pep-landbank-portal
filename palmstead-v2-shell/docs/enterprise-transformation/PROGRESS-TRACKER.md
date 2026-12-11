# Engineering progress

## 11 December 2026 · Project control and safe regression checks

- Compared the exact production alias, GitHub source and `rebuild` ref. Confirmed that the concurrent Company News release retained the previously released search fix.
- Added the repeatable V2 unit command and aligned the Home and Team tests with the current source. No runtime or database source changed in this slice.
- Recorded five verified findings. Three high-priority findings remain open or paused. One issue was released and verified live. One tooling issue has a local fix with workflow integration pending. This count describes only the findings in this register.
- Next release-control checkpoint: verify a GitHub CI run for the unit command and branch rules, then prepare the release-ref integration on the latest live source. Recovery execution remains paused. Use the existing responsive navigation and Pipeline plans for the next product journey.

## 11 December 2026 · Release branch and quotation regression

- PR #274 reconciled the production history with `rebuild`. GitHub Actions ran the 304-test suite before and after that merge, and Vercel deployed the matching tree. The merge and verification evidence are recorded in the pull request.
- The later live quotation release at `0f8323be` added four commits on top of that merge. The follow-up candidate keeps that exact live application, lockfile, Vercel configuration and database migration tree.
- Added eight local regression tests using fictional quotations. They cover mixed plot discounts, cedi and pesewa rounding, fixed and percentage deposits, deferred installments, saved snapshot round-trips, original PDF integrity, and Nova Site Visit destination handling.
- The tests exercise calculation and archive helpers. They use synthetic PDF bytes and do not exercise browser PDF layout, production storage or authorization. The reconciliation does not run the existing quotation migration.
