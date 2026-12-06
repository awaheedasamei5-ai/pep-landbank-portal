import type { Lead, SiteVisit } from '../../../types/domain';
import { visitCostStatus, type ApprovedDayCost, type VisitCostStatus } from './visitCostStatus.ts';

export type PerformancePool = 'personal' | 'company' | 'unlinked' | 'unknown';
type Visit = Pick<SiteVisit, 'id' | 'agentKey' | 'name' | 'contact' | 'visitDate' | 'createdAt' | 'site' | 'plot' | 'attended' | 'deletedAt' | 'leadId'> & { clientPool?: PerformancePool | null };
export type PerformanceLead = Pick<Lead, 'id' | 'agent' | 'amtPaid' | 'grandTotal' | 'date' | 'stage'>;
export type PerformanceAllocation = {
  visit_id: string; amount: number; charge_pool: string | null; charge_agent_key: string | null;
};
export type PerformanceIdentity = { key: string; name: string; role: 'agent' | 'manager' };

export interface SalespersonConversionStats {
  cohortKey: string;
  pool: PerformancePool;
  agentName: string;
  visitorsBrought: number;
  attended: number;
  noShow: number;
  unconfirmed: number;
  matchedLeads: number;
  converted: number;
  paidValue: number;
  costedVisits: number;
  awaitingCostApproval: number;
  approvedZeroCost: number;
  allocationMissing: number;
  attributedCost: number | null;
  costPerConversion: number | null;
  clients: Array<{
    visitId: string; name: string; contact: string; visitDate: string; bookedAt: string; site: string; plot: string | null;
    outcome: string; leadLinked: boolean; amountPaid: number | null;
    dealValue: number | null; leadDate: string | null; leadStage: string | null; approvedVisitCost: number | null;
    costStatus: VisitCostStatus;
  }>;
}

const poolNames = { company: 'Company Leads', unlinked: 'Unlinked bookings', unknown: 'Ownership unverified' };
const personalKey = (agentKey: string) => `personal:${agentKey}`;

// The stored pool is authoritative, not whether the viewer happens to be able
// to see a lead. Never fallback to the operational recorder for legacy rows.
type VisitPoolFields = Pick<Visit, 'agentKey' | 'leadId' | 'clientPool'>;

function visitPool(visit: VisitPoolFields): PerformancePool {
  if (visit.clientPool === 'personal') return visit.agentKey && visit.agentKey !== 'company' ? 'personal' : 'unknown';
  if (visit.clientPool === 'company') return 'company';
  if (visit.clientPool === 'unknown' || visit.leadId) return 'unknown';
  return 'unlinked';
}

export function scopedPerformanceVisits<T extends Visit>(visits: readonly T[], profile: PerformanceIdentity): T[] {
  return visits.filter((visit) => !visit.deletedAt && (
    profile.role === 'manager' || (visitPool(visit) === 'personal' && visit.agentKey === profile.key)
  ));
}

export function performanceLeadIds(visits: readonly Visit[]): string[] {
  return [...new Set(visits.flatMap((visit) => {
    const pool = visitPool(visit);
    return visit.leadId && (pool === 'personal' || pool === 'company') ? [visit.leadId] : [];
  }))].sort();
}

function verifiedLead(visit: Visit, lead: PerformanceLead | undefined) {
  const pool = visitPool(visit);
  if (!lead) return undefined;
  if (pool === 'personal' && lead.agent === visit.agentKey) return lead;
  if (pool === 'company' && lead.agent === 'company') return lead;
  return undefined;
}

function allocationMatches(visit: VisitPoolFields, allocation: PerformanceAllocation) {
  const pool = visitPool(visit);
  return allocation.charge_pool === pool && allocation.charge_agent_key === (pool === 'personal' ? visit.agentKey : null);
}

/** Keep an approved but unreconciled charge visible in the company-wide day ledger. */
export function reportChargeGroup(visit: VisitPoolFields, recorderName: string, allocation?: PerformanceAllocation) {
  const pool = allocation && !allocationMatches(visit, allocation) ? 'unknown' : visitPool(visit);
  return pool === 'personal'
    ? { key: personalKey(visit.agentKey), label: recorderName || visit.agentKey }
    : { key: pool, label: poolNames[pool] };
}

function verifiedCost(visit: Visit, allocation: PerformanceAllocation | undefined) {
  if (!allocation || !allocationMatches(visit, allocation)) return undefined;
  const amount = Number(allocation.amount);
  return Number.isFinite(amount) && amount >= 0 ? amount : undefined;
}

export function buildSvePerformanceRows(
  visits: readonly Visit[], profile: PerformanceIdentity, staff: readonly PerformanceIdentity[],
  leads: readonly PerformanceLead[], allocations: readonly PerformanceAllocation[],
  approvedDays: readonly { visitDate: string; decision: ApprovedDayCost }[],
): SalespersonConversionStats[] {
  const groups = new Map<string, { pool: PerformancePool; name: string; visits: Visit[] }>();
  const staffNameByKey = new Map([...staff, profile].map((person) => [person.key, person.name]));
  for (const visit of scopedPerformanceVisits(visits, profile)) {
    const pool = visitPool(visit);
    const key = pool === 'personal' ? personalKey(visit.agentKey) : pool;
    const group = groups.get(key) ?? {
      pool, name: pool === 'personal' ? staffNameByKey.get(visit.agentKey) ?? visit.agentKey : poolNames[pool], visits: [],
    };
    group.visits.push(visit);
    groups.set(key, group);
  }

  const roster = profile.role === 'manager' ? staff.filter((person) => person.role === 'agent') : [profile];
  for (const person of roster) {
    const key = personalKey(person.key);
    if (!groups.has(key)) groups.set(key, { pool: 'personal', name: person.name, visits: [] });
  }

  const leadsById = new Map(leads.map((lead) => [lead.id, lead]));
  const costByVisit = new Map(allocations.map((allocation) => [allocation.visit_id, allocation]));
  // The query is ordered by latest finalized decision first (same as SQL).
  const decisionByDate = new Map<string, ApprovedDayCost>();
  for (const day of approvedDays) {
    if (!decisionByDate.has(day.visitDate)) decisionByDate.set(day.visitDate, day.decision);
  }
  return [...groups].map(([cohortKey, { pool, name, visits: cohortVisits }]): SalespersonConversionStats => {
    const matched = new Map<string, PerformanceLead>();
    let attributedCostPesewas = 0;
    let costedVisits = 0;
    let awaitingCostApproval = 0;
    let approvedZeroCost = 0;
    let allocationMissing = 0;
    const clients = cohortVisits.map((visit) => {
      const lead = visit.leadId ? verifiedLead(visit, leadsById.get(visit.leadId)) : undefined;
      if (lead) matched.set(lead.id, lead);
      const rawAllocation = costByVisit.get(visit.id);
      const cost = verifiedCost(visit, rawAllocation);
      const costStatus = visit.attended === true && rawAllocation && cost === undefined
        ? 'allocation-missing'
        : visitCostStatus(visit.attended === true, cost, decisionByDate.get(visit.visitDate));
      if (costStatus === 'awaiting-approval') awaitingCostApproval += 1;
      if (costStatus === 'approved-zero') approvedZeroCost += 1;
      if (costStatus === 'allocation-missing') allocationMissing += 1;
      if (visit.attended === true && cost !== undefined) {
        costedVisits += 1;
        attributedCostPesewas += Math.round(cost * 100);
      }
      return {
        visitId: visit.id, name: visit.name, contact: visit.contact, visitDate: visit.visitDate,
        bookedAt: visit.createdAt, site: visit.site, plot: visit.plot,
        outcome: visit.attended === true ? 'Attended' : visit.attended === false ? 'Did not attend' : 'Unconfirmed',
        leadLinked: !!visit.leadId, amountPaid: lead?.amtPaid ?? null, dealValue: lead?.grandTotal ?? null,
        leadDate: lead?.date ?? null, leadStage: lead?.stage ?? null,
        approvedVisitCost: costStatus === 'approved-zero' ? 0 : visit.attended === true ? cost ?? null : null,
        costStatus,
      };
    }).sort((a, b) => b.visitDate.localeCompare(a.visitDate));
    const matchedLeads = [...matched.values()];
    const converted = matchedLeads.filter((lead) => lead.grandTotal > 0 && lead.amtPaid >= lead.grandTotal).length;
    const hasCost = costedVisits + approvedZeroCost > 0;
    const attributedCost = attributedCostPesewas / 100;
    return {
      cohortKey, pool, agentName: name,
      visitorsBrought: cohortVisits.length,
      attended: cohortVisits.filter((visit) => visit.attended === true).length,
      noShow: cohortVisits.filter((visit) => visit.attended === false).length,
      unconfirmed: cohortVisits.filter((visit) => visit.attended === null).length,
      matchedLeads: matchedLeads.length, converted,
      paidValue: matchedLeads.reduce((sum, lead) => sum + Math.max(0, lead.amtPaid), 0),
      costedVisits, awaitingCostApproval, approvedZeroCost, allocationMissing, attributedCost: hasCost ? attributedCost : null,
      costPerConversion: hasCost && converted > 0 ? attributedCost / converted : null,
      clients,
    };
  }).sort((a, b) => Number(a.pool !== 'personal') - Number(b.pool !== 'personal')
    || b.visitorsBrought - a.visitorsBrought || a.agentName.localeCompare(b.agentName));
}
