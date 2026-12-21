# Vendor register and payable completeness

## Problem and accounting rule

The V2 Vendor screen currently reads only the first 200 bills, then computes its unpaid and overdue cards from that partial list. Vendor and payment queries also inherit the Supabase row limit. Once those limits are reached, Management may see a believable but understated payable. A failed read can be mislabelled as an access denial because the screen tests a missing role result before displaying the query error.

Accounts payable must be based on every visible approved invoice and every unreversed settlement allocated to that invoice. Ageing is by due date, with outstanding amount per invoice; an approved invoice is an obligation and a payment is settlement, not a second expense. The existing Finance RLS stays the authority for which rows each viewer may read. This phase changes no approval or posting rule.

## Implementation slice

1. Read vendors, bills, people, payments and payment reversals in deterministic pages with exact row counts. Verify page length, stable count and unique IDs. If a source changes during the read, fails, or exceeds a bounded safety limit, show an error and withhold all payable totals. Never display a total derived from a capped response.
2. Keep the existing source identifiers and ledger links. Calculate outstanding in pesewas after excluding reversed payments. Do not include draft, submitted, rejected or cancelled bills in payables.
3. Show a searchable bill register with status filter and local pages so the complete fetched dataset does not render as thousands of cards. State how many of the verified bills the list currently shows. Keep the selected bill detail and settlement actions intact.
4. Test page boundaries, count drift, duplicates, reversals and the error state. Run the type and production build gates; verify the exact preview as Management and Staff, merge only to `rebuild`, and reload V2 production. No live vendor or payment fixture is needed for this read-only repair.

This client-side bounded register is an accuracy repair, not a final high-volume accounting architecture. A server-scoped payable aggregate and server-paginated register remain the long-term path for large ledgers and point-in-time reporting. See [Supabase pagination](https://supabase.com/docs/reference/javascript/range) and [ERPNext Accounts Payable ageing](https://docs.frappe.io/erpnext/accounts-receivable-and-payable).
