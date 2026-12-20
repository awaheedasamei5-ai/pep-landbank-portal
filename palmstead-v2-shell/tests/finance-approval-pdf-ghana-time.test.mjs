import assert from "node:assert/strict";
import test from "node:test";

import {
  buildFinanceBudgetPdf,
  buildFinanceRequestPdf,
} from "../src/app/(main)/dashboard/finance/_components/approval-documents.ts";

const previous = "2026-12-31T23:55:00Z";
const current = "2027-01-01T00:10:00Z";
const request = {
  id: "fictional-request",
  requester: "Sample Staff",
  department: "Operations",
  category: "Travel",
  purpose: "Example approval for document testing",
  amount: 125,
  needed_by: "2027-01-06",
  status: "approved",
  revision: 2,
  created_at: previous,
  approved_at: current,
  approved_budget_revision: 3,
  events: [
    {
      event_type: "submitted",
      from_status: null,
      to_status: "submitted",
      note: "",
      occurred_at: previous,
      actor_name: "Sample Staff",
    },
    {
      event_type: "approved",
      from_status: "submitted",
      to_status: "approved",
      note: "",
      occurred_at: current,
      actor_name: "Sample Reviewer",
    },
  ],
};
const budget = {
  id: "fictional-budget",
  department: "Operations",
  category: "Travel",
  fiscal_year: 2027,
  revision: 3,
  amount: 500,
  status: "active",
  reason: "Fictional budget",
  activated_at: current,
  committed: 125,
  verifiedExpense: 0,
  monthlyPlan: null,
};

for (const zone of ["Africa/Accra", "America/Los_Angeles", "Pacific/Kiritimati"]) {
  test(`finance approval documents print Ghana dates in ${zone}`, () => {
    const original = process.env.TZ;
    process.env.TZ = zone;
    try {
      assert.equal(Intl.DateTimeFormat().resolvedOptions().timeZone, zone);
      const req = buildFinanceRequestPdf(request).output();
      const dep = buildFinanceBudgetPdf(budget).output();
      const unapproved = buildFinanceRequestPdf({ ...request, approved_at: null, events: [] }).output();
      const draft = buildFinanceBudgetPdf({ ...budget, activated_at: null }).output();
      assert.equal((req.match(/31 Dec 2026, 23:55/g) ?? []).length, 2);
      assert.equal((req.match(/1 Jan 2027, 00:10/g) ?? []).length, 2);
      assert.match(req, /Ghana time/);
      assert.match(req, /2027-01-06/);
      assert.match(req, /GHS 125\.00/);
      assert.match(dep, /1 Jan 2027, 00:10/);
      assert.match(dep, /Ghana time/);
      assert.match(dep, /GHS 500\.00/);
      assert.doesNotMatch(unapproved, /1 Jan 2027, 00:10/);
      assert.doesNotMatch(draft, /1 Jan 2027, 00:10/);
      assert.doesNotMatch(req + dep, /31 Dec 2026, 16:10|1 Jan 2027, 13:55/);
    } finally {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    }
  });
}
