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

## Actual public Next routes — second local gate

With pinned dependencies installed in a **clean checkout containing no .env files**
and Poppler's `pdftotext` available:

    node --test tests/load-public-routes.test.mjs
    node scripts/load-public-routes.mjs --users=1
    node scripts/load-public-routes.mjs --users=5
    node scripts/load-public-routes.mjs --users=10

This launches its own Next development request handler on an ephemeral loopback
port, accepts no target argument, and passes a minimal fictional environment
(no inherited API credentials; dummy Supabase points to loopback). Its public
read-only workload is fixed: /api/health, both sample contract routes, invalid
estate 404, and mixed-venue bursts. External production targets, arbitrary reads,
logins, and mutations are not included. Responses check health exact JSON/no-store,
404, PDF signature, content type/disposition, nosniff/noindex/cache policy,
ten DRAFT-marked pages, expected survey plans and fictional estate references.
Each distinct PDF hash is extracted and checked once. Exit nonzero on failed
response or validation. First request timings include dev compilation; report
warm groups separately. No customer records are read; no files are published.

Measured once on local cloud computer, rebuild ce7601012; all 76 fixed-route
requests across three separate process runs passed:

| Concurrent clients | Health warm p95 | Royal Palm warm p95 | Nova Royale warm p95 | Mixed max |
|---:|---:|---:|---:|---:|
| 1 | 9 ms | 161.35 ms | 294.32 ms | 197.29 ms |
| 5 | 31.74 ms | 292.56 ms | 292.38 ms | 383.73 ms |
| 10 | 52.57 ms | 331.80 ms | 282.93 ms | 401.30 ms |

Each same-estate warm group had one distinct PDF hash, consistent with same
output under concurrent requests. This does not prove renderer invocation
counts (singleflight unit tests separately verify deduplication). Small groups
are smoke checks; nearest-rank p95 equals maximum for five/ten clients.
Measurements include HTTP body transfer, exclude offline PDF extraction; no
CDN, real production function, authenticated staff, database or network capacity
claim. Client-specific authorization, real app load, cold Vercel instances and
sustained tests remain separate gates.

## Actual authenticated-data reader code (fictional loopback only)

Run using the pinned project dependencies and Node's TypeScript transform:

    node --experimental-transform-types --test tests/load-client-readers.test.mjs
    node --experimental-transform-types scripts/load-client-readers.mjs --users=1
    node --experimental-transform-types scripts/load-client-readers.mjs --users=10
    node --experimental-transform-types scripts/load-client-readers.mjs --users=50
    node --experimental-transform-types scripts/load-client-readers.mjs --users=100

This exercises the real Pipeline Activity and Client payment-history reader
functions and the installed Supabase JS/PostgREST client concurrently over
HTTP. The server is created in-process on an ephemeral 127.0.0.1 port; the
fetch adapter rejects any other origin and non-GET method, and disallows
redirects. No production credentials, browser sessions, supplied target URL,
database, writes, or external providers. Synthetic job-specific IDs are used
to check exact query scope, projected columns, ordering, exact count, a
137-row cap, all returned row IDs/owners and approved payment totals down to
pesewas. A final pending payment must not enter the approved total. Incomplete
and foreign-row responses are deliberately rejected in isolated unit tests.

This is a **closed-loop reader benchmark**, not a full authenticated UI,
PostgreSQL/RLS test or a representative network/hosting simulation. Each
journey concurrently fetches two histories. Nine out of ten journeys have
37 activities and 6 payment rows; every tenth has 1,001 of each. Each job
has a 15-second abort deadline, and the stage exits nonzero on a failed
journey or query-contract violation. The fixed caps are 20/100/250/1,000 total
journeys for 1/10/50/100 simultaneous virtual readers respectively.
No stage supports 250/500/1,000 concurrent users. Results include p50/p95/p99
of both readers together (including connection startup and parsing), p95 by
history size, fixture body bytes, peak active journeys and fetches awaiting
headers, and local event-loop delay. A thousand completed journeys at 100
active slots is not a thousand concurrent users.

Example run on the local cloud computer, December 29, 2026, rebuild
0e0eab12acaa8d8948d1f4093fb18545f463f3ed:

| Active slots | Completed journeys | HTTP requests | Errors | Journey p95 |
|---:|---:|---:|---:|---:|
| 1 | 20 | 68 | 0 | 32.47 ms |
| 10 | 100 | 340 | 0 | 162.49 ms |
| 50 | 250 | 850 | 0 | 998.10 ms |
| 100 | 1,000 | 3,400 | 0 | 2,147.07 ms |

All fixture query contracts and reconciliations passed; 100 slots returned
about 77.2 MB of JSON response bodies, with local event-loop p95 52.85 ms.
At 50 and 100 active slots, tail latency increased materially. This is a
diagnostic signal about this shared-process generator/reader fixture, not
a diagnosis of the hosted database. Do not increase concurrency on this
basis or claim a 1,000-user production limit. Calibrate cold and warm
connections and a paced/sustained workload; compare typical and large
histories and an isolated representative PostgreSQL/data-policy environment
before applying any hosted acceptance threshold. No production stress test.

A separate fixed-arrival calibration is available:

    node --experimental-transform-types scripts/load-client-readers.mjs --paced

It offers 100 reader journeys/second for ten seconds with at most 100 active
journeys. Late generator arrivals (one arrival interval or more) and
capacity drops are counted separately, never queued or replayed. Completed
journey latency does not hide offered-but-dropped arrivals: any missed
journey makes the command exit nonzero. The first measured paced run offered
1,000, started and completed 995, had five late generator arrivals, zero
capacity drops, zero reader errors or query-scope violations, and 3,390 HTTP
requests. Peak active journeys were four, not 100. Completed-journey p95 was
17.03 ms (typical 6.04 ms; large 39.66 ms). That run **did not pass the full
offered workload**, because five arrivals were missed by the generator. It
indicates that cold concurrent bursts and paced reads behave very differently
on this machine; it does not establish a production service-level target.
A separate load generator and representative isolated backend are the next
calibration gates.

A repeat of the final closed-loop harness at 100 slots in an otherwise idle
local run again completed 1,000/1,000 with 3,400 requests and no errors;
journey p95 was 1,952.05 ms. Running the same stage while the unit suite was
also running increased p95 to 3,143.20 ms. This sensitivity reinforces the
need to keep load generator and system-under-test resources separate before
grading production capacity.

## Native PostgreSQL lead-history index calibration

The hosted catalog (metadata only, December 29, 2026) showed no leading
lead_id index for Activity or payments; both currently have small tables
(estimated 164 and 22 live rows). This is future-volume preparation, not
a diagnosis of a current slow query or a measured live speedup.

Native PostgreSQL 17.12 ran locally with a fresh fictional database and a
loopback-only listener (no hosted connection or actual data). Fixture:
5,000 leads, 301,941 activities and 151,971 payments including NULL lead
IDs, date ties, pending payments and a 1,001-row history. Existing relevant
index shapes and simplified test identity functions reproduced the principal
Manager/Staff/customer visibility predicates; these are not the complete
hosted Supabase authorization functions or infrastructure. An eight-connection
local pool ran exact lead filters, stable order, 250-row pages and separate
exact count queries. All returned IDs and approved amounts were checked.
The native calibration uses PostgreSQL queries, not a full PostgREST or UI
request path.

The migration `20261229065848_lead_history_read_indexes.sql` adds two
non-unique partial indexes for linked lead history only. No data or RLS
change. Results from the exact migration run:

| Synthetic 10-client workload | Before | After |
|---|---:|---:|
| 60 completed journeys | 60 | 60 |
| Journey p95 | 790.51 ms | 69.42 ms |
| Total elapsed | 2,318.25 ms | 217.68 ms |
| Manager exact Activity page execution | 38.194 ms | 0.842 ms |
| Staff exact Activity page execution | 39.864 ms | 0.895 ms |
| Staff payment page execution | 17.032 ms | 2.576 ms |

Results were identical before and after (hash comparison of each ordered
history and approved total). The indexed 50-slot/250-journey run completed
with p95 231.41 ms; no equivalent 50-slot baseline was run. A test client
saw 801 approved payments from its own lead, no activities, and no other
client data; another Staff owner saw neither history. These fixture checks
do not certify live RLS. A pending writer lock on the second table made
the exact migration fail after its two-second lock timeout; neither index
remained. Both indexes built successfully on the unlocked fixture. Removing
the two new indexes restored the original plans/scope. At this synthetic
scale the indexes occupied about 17 MB and 7.2 MiB; there is additional
storage/write maintenance at scale. Current real tables are tiny, so no
production speedup or 1,000-user production capacity is claimed.

Release gate: recheck catalog/name conflicts and current table size, use a
transaction with the specified two-second lock timeout and 30-second statement
timeout, verify both index definitions and validity after commit, and avoid
retry loops during normal staff activity if a writer blocks the migration.
If a future rollback is separately authorized, drop only the two named indexes
in a short lock-bounded transaction (no row or schema changes). Do not apply
the migration to an arbitrary remote database or run production load.
