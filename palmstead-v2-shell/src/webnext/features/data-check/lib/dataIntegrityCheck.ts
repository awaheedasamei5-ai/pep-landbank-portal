import { approvedEntriesByLead, comparePaidBalance } from "../../payments/lib/paymentBalanceEvidence";
import type { Config, Lead, Payment, SiteVisit, Complaint, Referral, AllocationRequest } from '../../../types/domain';
import { computeLeadQuotationTotals } from '../../quotation/lib/quotationLogic';
import { getComplaintAging, getReferralAging, getAllocationAging } from '../../smart-insights/lib/smartInsightsLogic';

export type IssueSeverity = 'danger' | 'warn';

export interface DataIssue {
  leadId: string;
  leadName: string;
  agentDisplay: string;
  type: string;
  severity: IssueSeverity;
  detail: string;
}

function contactMatches(a: string | null | undefined, b: string | null | undefined, name1: string, name2: string): boolean {
  const ca = String(a ?? '').replace(/\D/g, '');
  const cb = String(b ?? '').replace(/\D/g, '');
  const nameMatch = name1.trim().toLowerCase() === name2.trim().toLowerCase() && name1.trim() !== '';
  if (ca && cb) return ca === cb && nameMatch;
  return nameMatch;
}

// docs/plans/19-data-check-plan.md -- ported from index.html's real
// runDataIntegrityCheck() (index.html:19180-19271) via the already-
// corrected web-next port -- scans every lead in scope for pricing/
// payment inconsistencies and record hygiene. Two checks are
// deliberately out of scope here (not silently dropped): "Missing
// payment plan" (a null payment_plan is already defaulted to 'Full
// Payment' upstream, so the real gap it would catch is masked before
// this function ever sees the lead) and "Unresolved task" (schedule
// items have no lead_id linkage, unlike the real schema this check
// depended on).
//
// One deliberate correction already made in the prior port, carried
// over as-is: the real "Ledger mismatch" check sums ALL of a lead's
// payments with no status filter, which would false-positive on every
// lead with a payment still awaiting approval (pending/declined
// payments live in the same table) -- amtPaid is only ever supposed to
// reflect *approved* payments (this app's own payments_sel RLS and
// applyApprovedPaymentToLead precedent), so this filters to approved-
// or-unset-status before summing.
export function runDataIntegrityCheck(
  leads: Lead[],
  payments: Payment[],
  siteVisits: SiteVisit[],
  config: Config,
  agentNameFor: (agentKey: string) => string = (k) => k,
  complaints: Complaint[] = [],
  referrals: Referral[] = [],
  allocationRequests: AllocationRequest[] = [],
): DataIssue[] {
  const issues: DataIssue[] = [];
  const entriesByLead = approvedEntriesByLead(payments);
  const leadById = new Map(leads.map((l) => [l.id, l]));

  leads.forEach((l) => {
    const totals = computeLeadQuotationTotals(config, l);
    const expectedUnit = l.plotType === 'Half Plot' ? config.halfPrice : config.fullPrice;
    const storedGrand = l.grandTotal;
    const agentDisplay = agentNameFor(l.agent);
    const push = (type: string, severity: IssueSeverity, detail: string) => issues.push({ leadId: l.id, leadName: l.name, agentDisplay, type, severity, detail });

    if (!l.unitPrice) {
      push('Missing unit price', 'danger', 'Unit price is zero or blank — grand total is likely wrong.');
    } else if (Math.abs(l.unitPrice - expectedUnit) > 1) {
      push('Price mismatch', 'warn', `Unit price ${l.unitPrice} vs current ${l.plotType} price ${expectedUnit}. Could be a past promo — worth confirming.`);
    }

    if (Math.abs(storedGrand - totals.grand) > 1) {
      push('Total out of sync', 'danger', "Stored grand total doesn't match what the current numbers recalculate to.");
    }

    if (l.amtPaid > storedGrand + 1) {
      push('Overpaid', 'danger', 'Paid more than the grand total on file.');
    }

    const evidence = comparePaidBalance(l.amtPaid, entriesByLead.get(l.id) ?? []);
    if (evidence?.difference !== 0) {
      push('Ledger mismatch', 'danger', evidence
        ? "Amount paid differs from approved payment entries. Review the linked records."
        : "The payment amounts could not be verified. Review the linked records.");
    }

    if (!l.noPlots) {
      push('Missing quantity', 'danger', 'No. of plots is zero or blank.');
    }
    // No longer flags a Half Plot with noPlots between 0 and 1 -- noPlots
    // is a full-plot-equivalent count everywhere (0.5 IS one standard
    // Half Plot). A fractional value below 0.5 is a legitimate small
    // custom/partial lot, not an error.

    const isDead = l.stage === 'Lost' || l.amtPaid >= storedGrand;
    if (!l.contact) {
      push('Missing contact', 'warn', "No phone number on file — this client can't be reached or receive SMS/portal login.");
    }
    if (!l.nextAction && !isDead) {
      push('Missing next action', 'warn', 'No next action set — this lead has no follow-up plan.');
    }
    if (l.lastModifiedAt && !isDead) {
      const staleDays = Math.round((Date.now() - new Date(l.lastModifiedAt).getTime()) / 86400000);
      if (staleDays > 30) push('Stale lead', 'warn', `No updates in ${staleDays} days — this lead may need a follow-up call.`);
    }

    const today = new Date().toISOString().slice(0, 10);
    siteVisits
      .filter((v) => v.visitDate && v.visitDate < today && !(v.feedbackAfter ?? '').trim() && contactMatches(v.contact, l.contact, v.name, l.name))
      .forEach((v) => push('Unlogged site visit outcome', 'warn', `Site visit on ${v.visitDate} has no outcome/feedback recorded — was the result of this visit ever logged?`));
  });

  const contactGroups = new Map<string, Lead[]>();
  leads.forEach((l) => {
    const digits = String(l.contact ?? '').replace(/\D/g, '');
    if (digits.length < 9) return;
    const key = digits.slice(-9);
    if (!contactGroups.has(key)) contactGroups.set(key, []);
    contactGroups.get(key)!.push(l);
  });
  contactGroups.forEach((group) => {
    const distinctNames = new Set(group.map((l) => l.name.trim().toLowerCase()).filter(Boolean));
    if (distinctNames.size > 1) {
      group.forEach((l) => {
        const others = group
          .filter((x) => x !== l)
          .map((x) => x.name)
          .join(', ');
        const agentDisplay = agentNameFor(l.agent);
        issues.push({
          leadId: l.id,
          leadName: l.name,
          agentDisplay,
          type: 'Shared phone number',
          severity: 'danger',
          detail: `This phone number is also on ${others}'s lead — almost always means one of the two numbers was mistyped.`,
        });
      });
    }
  });

  // docs/plans/41-complete-system-findings-and-phased-fix-plan.md Phase 8
  // (C2.11) -- Data Check was almost entirely leads-scoped; Smart Insights
  // already proved Complaints/Referrals/Allocations are real, queryable
  // aging signals (see smartInsightsLogic.ts's own getComplaintAging/
  // getReferralAging/getAllocationAging). Reused directly here rather than
  // duplicated, so the two apps can never silently disagree on what
  // "aging" means for the same record. Each only becomes a Data Check item
  // when it resolves to a real lead in scope -- an unmatched complaint/
  // referral (no lead_id, or not in this viewer's own leads) has nothing
  // for Data Check to attach the issue to and is correctly left for Smart
  // Insights' own company-wide digest to surface instead, not forced here.
  getComplaintAging(complaints).forEach((c) => {
    const lead = c.leadId ? leadById.get(c.leadId) : undefined;
    if (!lead) return;
    issues.push({
      leadId: lead.id,
      leadName: lead.name,
      agentDisplay: agentNameFor(lead.agent),
      type: 'Complaint open 7+ days',
      severity: 'warn',
      detail: `A complaint logged ${c.createdAt.slice(0, 10)} for this client is still open.`,
    });
  });

  getReferralAging(referrals).forEach((r) => {
    const lead = r.referredLeadId ? leadById.get(r.referredLeadId) : undefined;
    if (!lead) return;
    issues.push({
      leadId: lead.id,
      leadName: lead.name,
      agentDisplay: agentNameFor(lead.agent),
      type: 'Referral pending 14+ days',
      severity: 'warn',
      detail: `A referral for this client logged ${r.createdAt.slice(0, 10)} hasn't been cleared yet.`,
    });
  });

  getAllocationAging(allocationRequests).forEach((a) => {
    const lead = leadById.get(a.leadId);
    if (!lead) return;
    issues.push({
      leadId: lead.id,
      leadName: lead.name,
      agentDisplay: agentNameFor(lead.agent),
      type: 'Allocation request pending 5+ days',
      severity: 'warn',
      detail: `An allocation request for this client (status: ${a.status}) has been waiting ${a.createdAt.slice(0, 10)} with no resolution.`,
    });
  });

  return issues;
}
