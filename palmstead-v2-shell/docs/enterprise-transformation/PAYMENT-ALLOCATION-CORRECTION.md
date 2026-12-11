# PAL-FIN-002 · Restored plot allocation eligibility

11 December 2026

## Approved workflow

1. Management opens an approved payment in Accounting and chooses the correction-only void option. Use this option when the payment takes a client below the allocation threshold and exactly one unassigned pending request must be cancelled.
2. PALMSTEAD retains the cancelled request, records the structured payment-correction reason and links the original payment. The existing void routine records the financial reversal and recalculates the balance.
3. The replacement is entered and its proof reviewed through the usual flow. Management selects the original voided payment in the approval queue and approves the replacement.
4. The server can raise a fresh pending request only when the linked replacement crosses the configured threshold and the client has no active request. Normal approvals and cancellations with no eligible correction link keep their existing behavior. Plot assignment stays a separate action.

## Design and boundaries

- The explicit correction action is the only source of eligibility for an automatic restart. Free-text reasons and unclassified historical cancellations do not authorize it.
- The migration keeps payment review, receipt and notification logic in the existing approval routine. It changes only the existing request gate and retains the truthful approval message from PAL-FIN-001.
- New active requests serialize on the client's row. Inserting a competing request or moving one between clients checks for an existing active request. Existing active records can still progress through their states. Cancelled records cannot be reactivated or moved to another client.
- A read-only aggregate found four client groups with duplicate active requests in the inspected project. The migration leaves them intact. Resolve any existing conflict separately with verified inventory and approval evidence.
- The pending-only cancellation action does not release a plot, discard an authorization in progress or clean up existing duplicate requests.

## Local verification

A disposable PostgreSQL 17 fixture replayed the approval and void definitions captured through read-only catalog inspection. It used fictional payment and allocation records, stubbed identity and evidence, and no delivery worker.

- A GHS 1,000.00 contract went from GHS 299.99 paid to GHS 300.00 and one eligible pending request.
- The approved correction reversed one pesewa, preserved the cancellation reason, and linked the replacement. Approving the linked replacement restored the GHS 700.00 balance and created exactly one fresh pending request.
- A second session approving another replacement against the same cancellation and a concurrent manual insert both waited. After the first transaction committed, neither created a duplicate.
- Other cancellation reasons, an unlinked approval, an unrelated client's payment, and an allocation awaiting authorization were refused or left unchanged as applicable.
- A linked replacement below the threshold created no request. A cancelled request could not be moved to another client. A failed void rolled back the cancellation. An existing duplicate fixture remained intact and rejected another active insert.

The production-mode build and all 313 unit tests passed. Management exercised both Finance controls at 1440px and 390px against intercepted browser requests.

The staged release still requires isolated hosted role, policy and storage verification, plus the project's migration and recovery gates. Production records, migrations, and deployment were outside this implementation and verification.
