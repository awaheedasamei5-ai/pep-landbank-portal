# Site Visit Experience and cost engine — 30 November 2026

## Reference and current state

The supplied three-page *Trulander JSF Ltd — Site Visit Experience Review* is the **client survey**: identity and visit, journey, staff relationship, site expectations, rating and recommendation, improvements, and purchase intent. Preserve its question order and answer choices in the public form; do not replace the client's raw answers with AI prose. The present public V2 form already contains these fields. The repair is primarily the visit-day staff flow and downstream report.

V2 stores bookings and attendance in `site_visits`, survey links in `site_visit_experience_invites`, raw answers in `site_visit_experience_submissions`, manager reviews and day narrative in `sve_day_reports`, estimates and actual spending in `weekly_visit_forms`, and **approved** per-attendee costs in `site_visit_cost_allocations`. The last table is authoritative for staff/client cost attribution. Never divide an unapproved daily estimate or unapproved actual across clients.

## Intended journey

1. Bookings appear company-wide by visit date in Authorization and Experience. On or after the visit date, the Experience feedback list shows exactly two primary decisions next to each client: **Attended** and **Didn't attend**. Cancelled bookings are excluded from decisions; an unconfirmed booking stays visibly unconfirmed.
2. On **Attended**, persist attendance, create or reuse the survey token, and send the public survey link by SMS. Show whether the provider accepted the SMS; retain a copy-link recovery action if delivery failed. Never imply a survey was delivered solely because an invite row exists.
3. On **Didn't attend**, persist the outcome and send a respectful one-time rescheduling offer to the client's recorded phone. A reply goes to staff for follow-up; staff changes the booking only through the existing reschedule action. A repeated click must not send another SMS. Record and expose a failed SMS so staff can follow up manually.
4. The site manager reviews each attending client's original answers and records discussion, objections, confidence, next action and owner. The manager fills a structured day checklist for journey/vehicle, staff, site conditions, incidents, complaints, resolutions and next-day follow-up. Keep authorship and timestamps. No-shows have an outcome and follow-up, not a fictitious client survey.
5. The actual expense entry uses the **same daily authorization form**. Management approves the actual figure before it becomes attributed cost. The day report shows estimate, entered actual, and approved actual as distinct states.
6. The consolidated PDF contains a designed opening summary and attendance/expense visuals, the manager's operational account, every original submitted client form with the manager's separate assessment, and a staff/client financial ledger with a reconciled total. A no-show has no cost allocation. Unlinked attending bookings are still counted and costed, with the missing pipeline link flagged. The internal report uses a restrained navy/green/orange hierarchy and compact cards rather than a long stack of form labels.
7. Staff dashboard: date and outcome filters; bookings, confirmed attendance, no-shows, unconfirmed, approved visit costs, cost per attendee, lead linkage, full-payment conversion and payment value. Management can filter staff and company leads and compare the same metrics in a doughnut visualization. Pipeline sales reports use the same `site_visit_cost_allocations` rows and `lead_id` linkage.

## Accounting definitions and controls

An approved *site-visit servicing cost* is a component of acquisition spend, **not the company's entire customer acquisition cost**. Show a cost-per-attendee and cost-per-fully-paid-client derived from visits separately from any broader CAC. Do not treat a booked visit, partial payment, or survey intention as a converted sale. Attribute each approved daily actual exactly once: the sum of allocations must equal that approved actual to the pesewa; show rounding adjustment in the final attendee row. Only Management-approved actuals enter financial analytics.

The two attendance actions must be date-gated and permission-checked on the server. SMS needs an idempotent record keyed by visit and outcome, valid phone, delivery status and safe retry. Sensitive client answers and cost data stay behind existing V2 RLS; the public survey token only grants submission for that visit. Tests must use synthetic visits, never send test SMS to a real client, and restore test rows. Check Management and Staff views on desktop/mobile, download and render the PDF, then deploy V2 `rebuild` only per `docs/DEPLOY_INSTRUCTIONS.md`.

## Phases

- **A — Visit-day decisions:** two-action Experience list, attendance outcome, SMS result/fallback, remove duplicate decision controls from the day editor.
- **B — Manager review and money:** structured internal form, shared actual-expense entry, approved cost state, strict reconciliation.
- **C — Consolidated PDF:** original survey pages and manager/cost appendices with visual QA.
- **D — Analytics:** filtered staff and Management dashboards, staff comparison, one authoritative allocation model across Experience, Site Visits and Pipeline.
- **E — Release:** schema/security review, unit and browser flow tests for both roles, PDF render review, production deployment and live confirmation.

GitHub references for mature workflow patterns: [ERPNext](https://github.com/frappe/erpnext) (linked CRM/accounting records) and [Odoo](https://github.com/odoo/odoo) (field service flow). Their code and data models are incompatible with this React/Supabase app and are not copied wholesale. External guidance: Qualtrics transactional surveys (send after a real interaction), Salesforce field-service reports (date, visit, outcome, evidence), and HubSpot CAC definitions (keep visit cost distinct from full CAC).
