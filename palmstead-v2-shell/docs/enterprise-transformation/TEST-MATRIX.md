# Regression test matrix

| Check | Method and isolation | Evidence |
| --- | --- | --- |
| JavaScript and TypeScript unit tests | Run `npm run test:unit` from `palmstead-v2-shell` using Node 24. It runs the existing `tests/*.test.mjs` and `tests/*.test.cjs` files. | 304 passing checks after repairing the harness and two stale fixtures. |
| Build check | Existing GitHub Actions workflow `.github/workflows/palmstead-v2-ci.yml` performs npm install via the lockfile and runs the production build with dummy Supabase settings. | Existing workflow covers builds, while the new unit command is available locally. |
| Client search | Production-mode local build, isolated hosted bundle and the freshly deployed live bundle. Browser requests use synthetic Staff and Management responses at 390px and 1440px, and database writes are blocked. | Local, hosted and live checks passed for name search, Ghana phone formats, expected client link and owner filtering. |
| Database and external delivery | Use dedicated synthetic fixtures and a verified separate backend. | PostgreSQL migration tests, end-to-end browser fixtures and provider checks run separately from the unit command. Full staging and recovery verification remain open. |
