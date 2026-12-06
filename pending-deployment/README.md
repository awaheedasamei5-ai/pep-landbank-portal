# Pending Deployment: Palmstead Home

## Release order
- #268: compact Home header, Overview/Sales navigation, and approved-collections chart. Merged to the V2 branch, not live due to the Vercel daily deployment limit.
- This branch: Pipeline at a glance first on Overview; responsive Today and next lanes for Operations and Site Visits; consolidated Company Sales Overview and clickable metric cards.
- If this slice passes its checks on the exact #268 baseline, release both together in one production build. Do not promote a preview or include unrelated drafts.

## Before and after the release
- Verify the exact file diff, base commit, source-only scope and build/TypeScript checks. No provider settings, data, notification, or permission changes.
- Check wide layout, phone and 200% text, long and empty rows, role-scoped Operations, and failed reads with fictional fixtures.
- On production, verify the domain points to the expected build. Read-only: verify Overview and Sales, the approved figures and charts, and the existing Operations and Site Visits destinations using the authorized test session. Do not open or change actual records for the test.
- Report Staff and Management check results separately. If there is no Staff session, record that gap instead of assuming parity.
- Banner Footprint and Site Visit Satisfaction remain separate; this queue does not enable them.
