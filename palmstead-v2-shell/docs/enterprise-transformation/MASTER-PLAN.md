# PALMSTEAD V2 enterprise transformation

The master engineering directive governs this programme. This directory records verified release evidence, open findings and test results. Existing workflow plans in [docs/plans](../plans) supply module-specific requirements.

## Current scope

Continue production-safe V2 stabilization from the commit serving the live alias. Run development and browser checks with synthetic accounts and block production record writes and outbound delivery. The owner paused backup and restore execution. Audit observations about recovery remain open.

| Stage | Exit evidence |
| --- | --- |
| Project control | Recorded production commit and rollback candidate, release branch comparison, documented CI coverage and an isolated destination verified for the specific test |
| Research and audit | Existing workflow mapped against primary sources and observed behavior, confirmed findings ranked by business impact |
| Remediation | Small change, regression for the original defect, review of authorization and downstream impact, passing applicable checks |
| Release | Exact candidate tested in isolation, active production alias rechecked, live smoke and role checks pass |
| Recovery | A separate restore rehearsal records integrity, duration and coverage after the owner resumes the recovery work |

Keep the existing V2 URL and project as the release destination. The protective test build uses a separate project and dummy backend configuration. Live test fixtures represent application behavior with synthetic role and record responses. They provide no database-policy or full restore evidence.
