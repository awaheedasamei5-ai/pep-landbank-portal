# Pipeline client-open latency verification

Scope: My/Master Pipeline and Company Leads register → exact client workspace. This is a frontend request-scheduling change; it does not change a database policy, exact-lead authorization, or a live backend. No live records, external API calls, or real payments were used.

## Reproduced waterfall

An explicit client click began the Next route request. The verified lead query did not start until the new route's drawer mounted; a second wait followed the route wait. The Overview then started an individual payment-ledger request it did not need, even when the account could see only a read-only Company payment summary, already present on the lead snapshot. The client drawer's 155 ms CSS entrance was active while the layout was already present; it did not hold up the data request and is unchanged. Reduced-motion behavior is also unchanged.

The candidate starts the one exact lead read on the click, in parallel with the route request. The normal verified query may consume that read only once, within three seconds, for its exact viewer, record, workspace and query cache. It still requires a fresh result for this navigation (not a permissive list cache or a prior cached record). Other routes and direct links still do their own verified query. Overview and Conversations no longer start the ledger request, read-only Company doesn't start one, and Payments, relevant Visits & allocation, and Management Audit load it only when needed. These dependent sections no longer print a premature empty history or incomplete audit while the ledger loads; after a terminal read error they give a retry.

## Measured comparison

Production Next builds of baseline `78e283a` and candidate, local Chromium, fictional Staff at 390 px and Management at 1440 px. The fixture delayed the route response by 280 ms and exact lead/list response by 320 ms to expose the waterfall under equal controlled delays. Each access/route combination ran three times, 12 exact client opens per implementation. These are DOM milestones, not paint, live API latencies, mobile device CPU profiling or all-application results.

| Click milestone | Baseline median | Candidate median |
| --- | ---: | ---: |
| Route request starts | 4 ms | 3 ms |
| Exact lead request starts | 384 ms | 4 ms |
| Drawer shell commits | 366 ms | 330 ms |
| Verified record DOM (combined) | 727 ms | 373 ms |
| Verified record DOM (Pipeline) | 718 ms | 392 ms |
| Verified record DOM (Company Leads) | 734 ms | 351 ms |
| Individual ledger requests before selecting Payments | 1 per open | 0 |

The verified record median improved by about 354 ms (roughly half in this fixture), with no duplicated exact-lead read. A writable workspace requests the ledger on activation; a read-only Company summary doesn't. As a separate, unchanged control, Management sidebar → Company register continued to wait for the committed shell and then its own register read; three-run first-row medians were 724 and 676 ms. That small movement is **not** evidence of a shared-route change. It needs independent live measurement; don't describe this leaf optimization as a system-wide repair.

## Checks and remaining measurement

- Production compile and TypeScript passed.
- Seven isolated assertions checked exact lead ownership, missing/mismatched rows, one-shot handoff identity and scope, stale or superseded intent, and failed read semantics.
- Twelve timed opens verified route/read overlap, exact owner filter, and no pre-tab payment reads. Standard browser tests passed for two fictional staff and Management: Portal return focus, Mobile Back and PDF hit targets, filter retention, role gates, same-name leads, accessibility at 320 px / 200%, and reduced motion.
- Four fictional conversation-role journeys passed, including read-only Company and retry/write fixture cases. Browser scripts block all real requests and use only localhost fixtures; no production dataset has been run.
- Next use a signed-in, authorized browser on an ordinary device and capture cold/warm timings for click → visual feedback, route response, first verified data, and the major request families in each slow workspace. Compare API duration/size and client parsing/render to identify remaining frontend versus backend cost. Aggregate timings/sets without exporting contact or other private fields. Cross-app destinations should be measured independently rather than extrapolated from this client drawer.
