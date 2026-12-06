export type VisitClientPool = 'personal' | 'company' | 'unlinked' | 'unknown';

export const visitClientPoolLabels: Record<VisitClientPool, string> = {
  personal: 'Staff pipeline',
  company: 'Company Leads',
  unlinked: 'Unlinked',
  unknown: 'Ownership unverified',
};

export function visitClientPool(stored: unknown, leadId?: string | null): VisitClientPool {
  if (stored === 'personal' || stored === 'company' || stored === 'unlinked' || stored === 'unknown') return stored;
  return leadId ? 'unknown' : 'unlinked';
}

export function belongsToPersonalVisitPool(row: { clientPool?: unknown; leadId?: string | null; agentKey: string }, staffKey?: string): boolean {
  return !!staffKey && row.agentKey === staffKey && visitClientPool(row.clientPool, row.leadId) === 'personal';
}

export function matchesPersonalVisitCharge(row: { charge_pool?: unknown; charge_agent_key?: string | null }, staffKey?: string): boolean {
  return !!staffKey && row.charge_pool === 'personal' && row.charge_agent_key === staffKey;
}
