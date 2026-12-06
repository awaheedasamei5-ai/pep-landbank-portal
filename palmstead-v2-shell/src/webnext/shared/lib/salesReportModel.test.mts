import type { SalesReportData, SalesVisitAllocation } from "./salesReportData.ts";
import {
  buildSalesReport,
  compareSalesPeriods,
  ghanaDate,
  precedingSalesPeriod,
  salesPaymentPlanLabel,
} from "./salesReportModel.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

const data = {
  loadedAt: "2026-11-05T12:00:00Z",
  leads: [
    {
      id: "a",
      agent: "adams",
      name: "Client A",
      date: "2026-11-01",
      stage: "3",
      grandTotal: 100,
      amtPaid: 100,
      leadSource: "Referral",
      paymentPlan: "3 Months",
    },
    {
      id: "b",
      agent: "elias",
      name: "Client B",
      date: "2026-11-02",
      stage: "1",
      grandTotal: 200,
      amtPaid: 0,
      leadSource: "Banner",
      paymentPlan: "Full Payment",
    },
    {
      id: "c",
      agent: "company",
      assignedAgentKey: "adams",
      name: "Client C",
      date: "2026-11-03",
      stage: "2A",
      grandTotal: 300,
      amtPaid: 0,
      leadSource: "Website",
      paymentPlan: "6 Months",
    },
  ],
  activity: [
    {
      id: "call-a",
      leadId: "a",
      agentKey: "adams",
      action: "Call",
      outcome: "Reached — interested",
      createdAt: "2026-11-01T11:00:00Z",
    },
    {
      id: "legacy-call-a",
      leadId: "a",
      agentKey: "adams",
      action: "Pipeline update",
      method: "Phone Call",
      outcome: null,
      createdAt: "2026-11-01T11:30:00Z",
    },
    {
      id: "stage-a",
      leadId: "a",
      agentKey: "adams",
      action: "Payment approved",
      outcome: null,
      createdAt: "2026-11-01T12:00:00Z",
    },
    {
      id: "call-b",
      leadId: "b",
      agentKey: "elias",
      action: "Call",
      outcome: "No answer",
      createdAt: "2026-11-02T09:00:00Z",
    },
    { id: "call-c", leadId: "c", agentKey: "adams", action: "Call", outcome: null, createdAt: "2026-11-03T09:00:00Z" },
  ],
  visits: [
    {
      id: "visit-a",
      clientPool: "personal",
      leadId: "a",
      agentKey: "adams",
      agentName: "Adams",
      createdAt: "2026-11-01T08:00:00Z",
      visitDate: "2026-11-10",
      site: "North",
      status: "scheduled",
    },
    {
      id: "unlinked",
      leadId: null,
      agentKey: "elias",
      agentName: "Elias",
      createdAt: "2026-11-01T08:00:00Z",
      visitDate: "2026-11-11",
      site: "North",
      status: "scheduled",
    },
  ],
  payments: [
    { id: "paid-a", leadId: "a", agentKey: "elias", status: "approved", date: "2026-11-04", amount: 100 },
    { id: "pending-b", leadId: "b", agentKey: "elias", status: "pending", date: "2026-11-04", amount: 200 },
  ],
  conversations: [
    {
      id: "talk-a",
      leadId: "a",
      authorKey: "adams",
      channel: "call",
      body: "Will visit",
      nextAction: "Confirm time",
      nextActionDate: "2026-11-08",
      createdAt: "2026-11-03T10:00:00Z",
    },
    {
      id: "talk-c",
      leadId: "c",
      authorKey: "adams",
      channel: "message",
      body: "Company prospect",
      nextAction: null,
      nextActionDate: null,
      createdAt: "2026-11-03T12:00:00Z",
    },
  ],
  costs: [
    {
      id: "cost-a",
      leadId: "a",
      sourceType: "site_visit",
      amount: 25,
      note: "Shared visit cost",
      createdAt: "2026-11-11T12:00:00Z",
    },
  ],
} as unknown as SalesReportData;
const charge = (
  visitId: string,
  formId: string,
  leadId: string | null,
  chargePool: string,
  chargeAgentKey: string | null,
  amount: number,
): SalesVisitAllocation => ({
  visitId, formId, leadId, chargePool, chargeAgentKey, amount,
  calculatedAt: "2026-11-20T14:30:00Z",
});

const filters = {
  from: "2026-11-01",
  to: "2026-11-30",
  staffKey: "",
  source: "",
  stage: "",
  action: "",
  outcome: "",
  site: "",
  paymentPlan: "",
  pool: "",
  clientId: "",
};

test("Ghana dates use the local day at a UTC boundary", () => {
  assert.equal(ghanaDate("2026-11-01T23:30:00Z"), "2026-11-01");
});

test("unsupported payment plans are labelled for review and can be filtered", () => {
  assert.equal(salesPaymentPlanLabel("[object Object]"), "Unverified payment plan");
  assert.equal(salesPaymentPlanLabel("40000"), "Unverified payment plan");
  assert.equal(salesPaymentPlanLabel("4 Months"), "Unverified payment plan");
  assert.equal(salesPaymentPlanLabel("9 Months"), "9 Months");
  const legacy = {
    ...data,
    leads: data.leads.map((lead) => (lead.id === "a" ? { ...lead, paymentPlan: "[object Object]" } : lead)),
  } as SalesReportData;
  const personal = buildSalesReport(legacy, "mine", "adams", false, filters);
  assert.equal(personal.qualityIssues.find((issue) => issue.kind === "Unverified payment plan")?.id, "a");
  assert.deepEqual(
    buildSalesReport(legacy, "mine", "adams", false, { ...filters, paymentPlan: "Unverified payment plan" }).leads.map(
      (lead) => lead.id,
    ),
    ["a"],
  );
  assert.equal(
    buildSalesReport(legacy, "mine", "elias", false, filters).qualityIssues.filter(
      (issue) => issue.kind === "Unverified payment plan",
    ).length,
    0,
  );
});

test("a genuine call excludes automatic activity; cash excludes pending payments", () => {
  const report = buildSalesReport(data, "master", "manager", true, filters);
  assert.equal(report.calls.length, 4);
  assert.equal(report.activities.length, 5);
  assert.equal(report.reachedRate, 25);
  assert.equal(report.callsWithoutOutcome, 2);
  assert.equal(report.approvedPayments.length, 1);
  assert.equal(report.approvedPayments[0].amount, 100);
  assert.equal(report.visitRequestWithoutLead, 1);
  assert.equal(report.newLeadToVisitRate, 0); // A scheduled visit is not confirmed attendance.
});

test("staff visit conversion uses confirmed attendance within the selected dates", () => {
  const confirmed = {
    ...data,
    visits: data.visits.map((visit) => visit.id === "visit-a" ? { ...visit, attended: true } : visit),
  } as SalesReportData;
  const full = buildSalesReport(confirmed, "master", "manager", true, filters);
  assert.ok(Math.abs((full.newLeadToVisitRate ?? 0) - 100 / 3) < 0.00001);
  assert.equal(full.staff.find((row) => row.key === "adams")?.visitToPayingRate, 100);
  const beforeVisit = buildSalesReport(confirmed, "master", "manager", true, { ...filters, to: "2026-11-09" });
  assert.equal(beforeVisit.staff.find((row) => row.key === "adams")?.visitToPayingRate, null);
  assert.equal(beforeVisit.staff.find((row) => row.key === "elias")?.knownCostPerPayingClient, null);
});

test("sales cost coverage separates pending, approved zero, missing allocation and scoped staff", () => {
  const first = data.visits[0];
  const priced = [
    { ...first, id: "pending", visitDate: "2026-11-10", attended: true },
    { ...first, id: "zero", visitDate: "2026-11-11", attended: true },
    { ...first, id: "missing", visitDate: "2026-11-12", attended: true },
    { ...first, id: "allocated", visitDate: "2026-11-13", attended: true },
  ];
  const fixture = {
    ...data,
    visits: [...priced, data.visits[1]],
    visitAllocations: [charge("allocated", "form-13", "a", "personal", "adams", 25)],
    approvedVisitDays: [
      { formId: "form-11", visitDate: "2026-11-11", actualTotal: 0 },
      { formId: "form-12", visitDate: "2026-11-12", actualTotal: 25 },
      { formId: "form-13", visitDate: "2026-11-13", actualTotal: 25 },
    ],
  } as SalesReportData;
  const mine = buildSalesReport(fixture, "mine", "adams", false, filters);
  assert.equal(mine.awaitingVisitCostApproval, 1);
  assert.equal(mine.approvedZeroCostVisits, 1);
  assert.equal(mine.missingVisitCostAllocations, 1);
  assert.deepEqual(mine.clients[0].visitCostStates.map((entry) => entry.status),
    ["awaiting-approval", "approved-zero", "allocation-missing", "allocated"]);
  assert.equal(buildSalesReport(fixture, "mine", "elias", false, filters).awaitingVisitCostApproval, 0);
  assert.equal(buildSalesReport(fixture, "mine", "adams", false, { ...filters, to: "2026-11-10" }).approvedZeroCostVisits, 0);
});

test("attended unlinked visits remain visible by visit date without changing lead conversion or attributed cost", () => {
  const fixture = {
    ...data,
    visits: [{
      ...data.visits[1],
      createdAt: "2026-10-25T08:00:00Z",
      clientPool: "personal",
      attended: true,
    }],
    approvedVisitDays: [{ formId: "form-11", visitDate: "2026-11-11", actualTotal: 50 }],
  } as SalesReportData;
  const master = buildSalesReport(fixture, "master", "manager", true, filters);
  assert.equal(master.unlinkedAttendedVisits, 1);
  assert.equal(master.unlinkedVisitCostCoverage.missingVisitCostAllocations, 1);
  assert.equal(master.visitRequestWithoutLead, 0);
  assert.equal(master.newLeadToVisitRate, 0);
  assert.equal(master.attributedVisitCost, 0); // Historical lead ledger is not proof of an approved visit allocation.
  assert.equal(master.staff.find((row) => row.key === "elias")?.unlinkedAttendedVisits, 1);
  assert.equal(buildSalesReport(fixture, "mine", "adams", false, filters).unlinkedAttendedVisits, 0);
  assert.equal(buildSalesReport(fixture, "mine", "elias", false, filters).unlinkedAttendedVisits, 1);
  assert.equal(buildSalesReport(fixture, "company", "manager", true, filters).unlinkedAttendedVisits, 0);
  assert.equal(buildSalesReport(fixture, "master", "manager", true, { ...filters, staffKey: "adams" }).unlinkedAttendedVisits, 0);
  assert.equal(buildSalesReport(fixture, "master", "manager", true, { ...filters, to: "2026-11-10" }).unlinkedAttendedVisits, 0);
});

test("personal and company cohorts stay separate and staff cannot widen to master", () => {
  assert.deepEqual(
    buildSalesReport(data, "mine", "adams", false, filters).leads.map((lead) => lead.id),
    ["a"],
  );
  assert.deepEqual(
    buildSalesReport(data, "company", "adams", false, filters).leads.map((lead) => lead.id),
    ["c"],
  );
  assert.equal(buildSalesReport(data, "master", "adams", false, filters).leads.length, 0);
  assert.equal(buildSalesReport(data, "mine", "adams", false, filters).canCompareStaff, false);
  assert.equal(buildSalesReport(data, "mine", "adams", false, filters).visitRequestWithoutLead, 0);
  assert.equal(buildSalesReport(data, "company", "adams", false, filters).visitRequestWithoutLead, 0);
});

test("date and staff filters retain explicit denominators", () => {
  const report = buildSalesReport(data, "master", "manager", true, { ...filters, staffKey: "elias", to: "2026-11-02" });
  assert.equal(report.newLeads.length, 1);
  assert.equal(report.calls.length, 1);
  assert.equal(report.reachedRate, 0);
  assert.equal(report.approvedPayments.length, 0);
});

test("client evidence stays in its pool and receipts follow deal owner, not payment recorder", () => {
  const personal = buildSalesReport(data, "mine", "adams", false, filters);
  assert.deepEqual(
    personal.clients.map((client) => client.lead.id),
    ["a"],
  );
  assert.deepEqual(
    personal.conversations.map((entry) => entry.id),
    ["talk-a"],
  );
  assert.equal(personal.clients[0].attributedVisitCost, 0); // No verified visit allocation.
  assert.equal(personal.staff.find((row) => row.key === "adams")?.approvedCash, 100);
  const master = buildSalesReport(data, "master", "manager", true, filters);
  assert.equal(master.staff.find((row) => row.key === "company")?.clients, 1);
  assert.equal(master.staff.find((row) => row.key === "adams")?.clients, 1);
  assert.deepEqual(
    buildSalesReport(data, "master", "manager", true, { ...filters, pool: "company" }).clients.map(
      (client) => client.lead.id,
    ),
    ["c"],
  );
  assert.equal(
    buildSalesReport(data, "master", "manager", true, { ...filters, clientId: "a" }).visitRequestWithoutLead,
    0,
  );
  assert.equal(
    buildSalesReport(data, "master", "manager", true, { ...filters, pool: "company" }).visitRequestWithoutLead,
    0,
  );
  assert.deepEqual(
    buildSalesReport(data, "mine", "adams", false, { ...filters, clientId: "c", pool: "company" }).clients,
    [],
  );
});

test("contact recency uses full visible history, excludes future events, and stays in the owning pool", () => {
  const later = {
    ...data,
    loadedAt: "2026-11-23T12:00:00Z",
    activity: [...data.activity, { id: "future-call", leadId: "b", agentKey: "elias", action: "Call", createdAt: "2026-11-30T09:00:00Z" }],
  } as SalesReportData;
  const narrow = { ...filters, from: "2026-11-20", to: "2026-11-23" };
  const master = buildSalesReport(later, "master", "manager", true, narrow);
  assert.equal(master.calls.length, 0);
  assert.equal(master.needingContact, 2);
  assert.equal(master.clients.find((client) => client.lead.id === "b")?.daysSinceContact, 21);
  assert.equal(master.clients.find((client) => client.lead.id === "b")?.needsContact, true);
  assert.equal(master.clients.find((client) => client.lead.id === "a")?.needsContact, false);
  assert.equal(buildSalesReport(later, "mine", "adams", false, narrow).needingContact, 0);
  assert.equal(buildSalesReport(later, "company", "adams", false, narrow).needingContact, 1);
});

test("equal-length preceding period compares dated events within the same lead pool", () => {
  const selected = { ...filters, from: "2026-11-03", to: "2026-11-04", pool: "company" };
  const prior = precedingSalesPeriod(selected);
  assert.equal(prior.from, "2026-11-01");
  assert.equal(prior.to, "2026-11-02");
  const current = buildSalesReport(data, "master", "manager", true, selected);
  const previous = buildSalesReport(data, "master", "manager", true, prior);
  const compared = compareSalesPeriods(current, previous);
  assert.equal(compared.rows.find((row) => row.label === "New leads")?.current, 1);
  assert.equal(compared.rows.find((row) => row.label === "New leads")?.previous, 0);
  assert.equal(compared.rows.find((row) => row.label === "Genuine calls")?.current, 1);
  assert.equal(compared.rows.find((row) => row.label === "Approved receipts")?.current, 0);
  assert.equal(
    compared.rows.some((row) => row.label === "Pipeline value"),
    false,
  );
});

test("quality register identifies records without crossing personal and company pools", () => {
  const master = buildSalesReport(data, "master", "manager", true, filters);
  assert.deepEqual(
    master.qualityIssues.map((issue) => issue.id),
    ["call-c", "legacy-call-a", "unlinked"],
  );
  assert.equal(master.qualityIssues.find((issue) => issue.id === "unlinked")?.recordUrl, "/dashboard/site-visits/unlinked");
  assert.deepEqual(
    buildSalesReport(data, "mine", "adams", false, filters).qualityIssues.map((issue) => issue.id),
    ["legacy-call-a"],
  );
  assert.deepEqual(
    buildSalesReport(data, "company", "adams", false, filters).qualityIssues.map((issue) => issue.id),
    ["call-c"],
  );
  assert.equal(buildSalesReport(data, "master", "manager", true, { ...filters, site: "North" }).visitRequestWithoutLead, 1);
  assert.equal(buildSalesReport(data, "master", "manager", true, { ...filters, site: "South" }).visitRequestWithoutLead, 0);
});

test("unassigned company leads appear as current quality issues only in company scope", () => {
  const unassigned = {
    ...data,
    leads: [
      ...data.leads,
      { ...data.leads[2], id: "d", name: "Client D", date: "2026-10-01", assignedAgentKey: undefined },
    ],
  } as SalesReportData;
  const company = buildSalesReport(unassigned, "company", "adams", false, filters);
  assert.equal(company.unassignedCompanyLeads, 1);
  assert.equal(company.qualityIssues.find((issue) => issue.id === "d")?.kind, "Company lead without handler");
  assert.equal(buildSalesReport(unassigned, "mine", "adams", false, filters).qualityIssues.some((issue) => issue.id === "d"), false);
});

test("allocation-only names stay out of sales figures until valued or worked", () => {
  const source = data.leads[2];
  const allocation = {
    ...source,
    leadSource: "Plot allocation import",
    assignedAgentKey: undefined,
    contact: "",
    stage: "1",
    unitPrice: 0,
    grandTotal: 0,
    amtPaid: 0,
    notes: "Imported from allocation document",
    nextAction: "Confirm contact details and real payment history with client",
  };
  const imported = {
    ...data,
    leads: [
      ...data.leads,
      { ...allocation, id: "placeholder" },
      { ...allocation, id: "valued", grandTotal: 500 },
      { ...allocation, id: "worked" },
    ],
    conversations: [
      ...data.conversations,
      { id: "worked-note", leadId: "worked", authorKey: "adams", channel: "call", body: "Discussed plots", createdAt: "2026-11-04T09:00:00Z" },
    ],
  } as SalesReportData;
  const report = buildSalesReport(imported, "company", "adams", false, { ...filters, source: "Plot allocation import" });
  assert.deepEqual(report.leads.map((lead) => lead.id), ["valued", "worked"]);
  assert.equal(report.excludedImportPlaceholders, 1);
  assert.equal(report.qualityIssues.some((issue) => issue.id === "placeholder"), false);
  assert.equal(buildSalesReport(imported, "mine", "adams", false, filters).excludedImportPlaceholders, 0);
});




test("unlinked Company Leads and unknown visits do not become staff customers or spend", () => {
  const fixture = {
    ...data, visits: [
      {...data.visits[1], id: "company-no-link", leadId: null, clientPool: "company", attended: true},
      {...data.visits[1], id: "unknown-no-link", leadId: null, clientPool: "unlinked", attended: true},
    ],
  } as SalesReportData;
  const mine = buildSalesReport(fixture, "mine", "elias", false, filters);
  const company = buildSalesReport(fixture, "company", "manager", true, filters);
  const master = buildSalesReport(fixture, "master", "manager", true, filters);
  assert.equal(mine.unlinkedAttendedVisits, 0);
  assert.equal(company.unlinkedAttendedVisits, 1);
  assert.equal(master.unlinkedAttendedVisits, 2);
  assert.equal(master.staff.find(row => row.key === "elias")?.unlinkedAttendedVisits, 0);
  assert.equal(master.staff.find(row => row.key === "company")?.unlinkedAttendedVisits, 1);
});

test("Company acquisition visit spending is split from the same recorder's personal visits and reconciles exactly", () => {
  const base = { ...data.visits[0], attended: true as const, visitDate: "2026-11-17" };
  const company = { ...base, leadId: "c", clientPool: "company" as const };
  const fixture: SalesReportData = {
    ...data,
    leads: data.leads.map((lead) => lead.id === "c" ? { ...lead, amtPaid: lead.grandTotal } : lead),
    visits: [
      { ...base, id: "personal", clientPool: "personal" },
      { ...company, id: "linked" },
      { ...company, id: "unlinked-company", leadId: null },
      { ...company, id: "unlinked-grant", leadId: null, agentKey: "elias" },
      { ...company, id: "wrong-pool" },
      { ...company, id: "wrong-form" },
      { ...company, id: "wrong-link" },
      { ...company, id: "no-show", attended: false },
      { ...company, id: "cancelled", deletedAt: "2026-11-17T10:00:00Z" },
      { ...company, id: "pending", visitDate: "2026-11-22" },
      { ...company, id: "out-of-period", visitDate: "2026-10-10" },
      { ...company, id: "wrong-linked-pool", leadId: "a" },
    ],
    approvedVisitDays: [
      { formId: "current", visitDate: "2026-11-17", actualTotal: 130 },
      { formId: "previous", visitDate: "2026-11-17", actualTotal: 90 },
      { formId: "october", visitDate: "2026-10-10", actualTotal: 20 },
    ],
    visitAllocations: [
      charge("personal", "current", "a", "personal", "adams", 40.05),
      charge("linked", "current", "c", "company", null, 60.10),
      charge("unlinked-company", "current", null, "company", null, 27.10),
      charge("unlinked-grant", "current", null, "company", null, 2.75),
      charge("wrong-pool", "current", "c", "personal", "adams", 1),
      charge("wrong-form", "previous", "c", "company", null, 2),
      charge("wrong-link", "current", "a", "company", null, 3),
      charge("no-show", "current", "c", "company", null, 4),
      charge("cancelled", "current", "c", "company", null, 5),
      charge("wrong-linked-pool", "current", "a", "company", null, 6),
      charge("out-of-period", "october", "c", "company", null, 20),
    ],
    costs: [...data.costs, { id: "duplicate-lead-rollup", leadId: "c", sourceType: "site_visit",
      amount: 60.10, note: null, createdAt: "2026-11-17" }],
  };
  const master = buildSalesReport(fixture, "master", "manager", true, filters);
  assert.deepEqual(master.companyVisitCost, {
    linkedCost: 60.10, withoutClientLinkCost: 29.85, visibleApprovedCost: 89.95, paidInFullLinkedCost: 60.10,
    awaitingApproval: 1, allocationExceptions: 3,
  });
  assert.equal(master.staff.find((row) => row.key === "adams")?.attributedVisitCost, 40.05);
  assert.equal(master.staff.find((row) => row.key === "company")?.attributedVisitCost, 60.10);
  assert.equal(buildSalesReport(fixture, "mine", "adams", false, filters).companyVisitCost, null);
  assert.equal(buildSalesReport(fixture, "company", "manager", true, { ...filters, clientId: "c" })
    .companyVisitCost?.withoutClientLinkCost, null);
  assert.equal(buildSalesReport(fixture, "company", "manager", true, { ...filters, staffKey: "adams" })
    .companyVisitCost?.withoutClientLinkCost, 27.10);
  assert.equal(buildSalesReport(fixture, "company", "manager", true, { ...filters, to: "2026-11-10" })
    .companyVisitCost?.visibleApprovedCost, null);
});

test("Company acquisition summary does not charge unverified allocations or claim a conversion", () => {
  const visit = { ...data.visits[0], id: "company-zero", leadId: "c", clientPool: "company" as const, attended: true };
  const fixture: SalesReportData = {
    ...data,
    visits: [visit, { ...visit, id: "duplicate", visitDate: "2026-11-12" }],
    approvedVisitDays: [
      { formId: "no-spend", visitDate: visit.visitDate, actualTotal: 0 },
      { formId: "spend", visitDate: "2026-11-12", actualTotal: 60 },
    ],
    visitAllocations: [
      charge("duplicate", "spend", "c", "company", null, 60),
      charge("duplicate", "spend", "c", "company", null, 60),
    ],
  };
  const summary = buildSalesReport(fixture, "company", "adams", false, filters).companyVisitCost;
  assert.equal(summary?.linkedCost, 0);
  assert.equal(summary?.paidInFullLinkedCost, null);
  assert.equal(summary?.allocationExceptions, 1);
});
