# Verified read boundary for standalone Finance reports

This draft is off by default. The SQL in this directory is not a production migration. No behavior changes while `NEXT_PUBLIC_FINANCE_LEDGER_SNAPSHOT` is false or unset.

With the option enabled in a dedicated test build, standalone Payments and Expenses use one bounded database response under the caller's unchanged row policies, instead of assembling separate pages. The endpoint derives the staff owner from the authenticated active profile; never accept an owner key from the request. Company mode requires Management, and Payments also requires the existing company-wide payment read permission. Separate read and display logic verifies scope, date range, unique row identity, and exact receipt count; no fallback to older pages if the endpoint is unavailable. A range above the tested size limit is rejected rather than partly exported.

The existing Finance PDF refresh and sign-in checks still run. The Financial summary still uses its existing independently verified source reads: it is not a common snapshot, because the current Commission routine is VOLATILE SECURITY DEFINER. Do not enable a broad summary snapshot or change Commission as part of this prototype.

Checks:
- Real local Auth and PostgREST: role/scope, 1,001 staff rows in one JSON envelope, Management visibility, inactive/guest and limited Management denied.
- Real local PostgreSQL: exact function during two-session correction, 12,000-row bound, and expense scope.
- Frontend: fail closed on wrong dates or owner, duplicate IDs, incomplete envelope or unavailable endpoint. Existing report paging and expense refresh fixture tests remain green.

Before any live rollout, translate the reviewed SQL into an explicit migration and verify the managed provider’s permissions and response size using fictional records, including the upper 5 MiB bound, staging preview with the option enabled, performance on representative range sizes, and exact signed export. Roll back the browser flag rather than altering records if the new read isn't ready.
