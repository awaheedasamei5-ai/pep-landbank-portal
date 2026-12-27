# Palmstead scaling verification — fixture, first gate

Run from `palmstead-v2-shell` using Node 22+:

    node --test tests/load-fixture.test.mjs
    node scripts/load-fixture.mjs --users=1 --iterations=3
    node scripts/load-fixture.mjs --users=10 --iterations=3
    node scripts/load-fixture.mjs --users=100 --iterations=3

This is a synthetic **transport** baseline; it does not measure Next.js,
Supabase, Redis, real authorization, storage, or a staff browser. The six routes
model read shapes only, returning deterministic fictional owner data. It creates
its own loopback HTTP server; target/credential flags are forbidden, no proxy or
redirect following, no requests to a production URL. Limits: 100 simulated users,
20 iterations, 6 reads per iteration, one outstanding request per user, 5s
request deadline. Every error or unexpected payload is counted; no retries;
exit nonzero if any failed. Compare p50/p95/p99, error counts and throughput
overall and per workload. Measurements are hardware/run-specific.

## Next measured gates (not yet verified)

- Baseline actual production observability passively: Vercel request/error
  rates, function latency/cold starts, Supabase query statistics and connection
  utilisation, storage transfer, queue depth/oldest age. No active load on live.
- Local app integration: use existing synthetic Next/browser tests and isolated
  PostgreSQL schema with deterministic fabricated owners/roles/data; mock SMS,
  email, AI and storage; deny external network. Expand fixture to real query
  routes and exact paginated row counts, auth scope mismatch and revoked
  permission, conflict on simultaneous leave booking, finance duplicate retry,
  exact contract PDF and recovery. Ensure load-test writes go only to disposable
  local fixtures and can never dispatch any external effects.
- Real user profile sample: staff 60% Home/Pipeline, 15% site visit/attendance,
  10% quotations/documents, 10% Finance, 5% Management/Leave; revise after actual
  usage evidence. Existing routes: /dashboard/default, /dashboard/pipeline,
  /dashboard/site-visits, /dashboard/attendance, /dashboard/quotation,
  /dashboard/finance, /dashboard/contract-of-sale/vault, /dashboard/leave/plan.
  Existing browser tests cover Home/Pipeline/visit and dossier; add repeatable
  Android-sized 390x844 flows with 150ms RTT, 1.5 Mbps downlink, slow CPU,
  offline/reconnect, cold/warm cache. Capture LCP, INP, navigation-to-ready
  and per-workflow correctness rather than using HTTP timing alone.
- Proposed initial performance targets to calibrate once real baseline exists:
  read p95 <= 500ms/p99 <= 1.5s, interactive shell/data-ready p95 <= 2.5s
  on profiled mobile, LCP <= 2.5s and INP <= 200ms, <0.5% unexpected HTTP
  errors, zero cross-role leakage, zero duplicates or financial discrepancy,
  no lost queued work. Explicit expected 409/conflicts are correctness outcomes,
  not hidden errors; 429 must honour backpressure/retry-after. Heavy job
  enqueue p95 <= 500ms, queue oldest-age and completion p95 scoped by job.
- In a separately authorized isolated representative environment only:
  ramp 1→10→50→100 active VUs (10–20s think time; 5m ramp, 15m hold),
  measure requests/s independently of VUs; compare cold and warm results.
  Sustain and recover 100 users before considering 250/500/1000 VUs, then
  10m ramp/30m hold and burst/soak. 1000 registered accounts is not 1000
  simultaneous sessions; define SLA with usage profile and budget. A 1000-user
  test needs an explicit separate approval, isolated target and calibrated
  infrastructure. No live load test. Stop if any correctness breach, 5xx >= 2%
  or repeated threshold breach, queue backlog growing, database connection
  occupancy >= 80%, or agreed resource/cost budget reached; remove traffic
  and verify recovery, no unbounded auto retry.
- Compare each caching/queue/index/scaling release against the same data
  distribution, warmup and workload. Require correctness gates plus no >10%
  regression in agreed latency, error or DB/resource measurements, roll back
  on regression. Production deployment verified with normal single-user
  smoke checks and passive telemetry only until an authorized canary plan.
