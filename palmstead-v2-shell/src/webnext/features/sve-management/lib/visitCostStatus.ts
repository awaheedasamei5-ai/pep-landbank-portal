export type ApprovedDayCost = { status: string; approvedBy: string | null; actualTotal: number } | undefined;
export type VisitCostStatus = 'not-applicable' | 'allocated' | 'approved-zero' | 'awaiting-approval' | 'allocation-missing';

/** An approved zero-cost visit is distinct from a visit awaiting approval. */
export function visitCostStatus(attended: boolean, allocation: number | undefined, day: ApprovedDayCost): VisitCostStatus {
  if (!attended) return 'not-applicable';
  if (allocation !== undefined) return 'allocated';
  if (day?.status === 'Finalized' && day.approvedBy) {
    return day.actualTotal === 0 ? 'approved-zero' : 'allocation-missing';
  }
  return 'awaiting-approval';
}

export const visitCostStatusLabel: Record<VisitCostStatus, string> = {
  'not-applicable': 'Not applicable',
  allocated: 'Approved allocation',
  'approved-zero': 'Approved at zero cost',
  'awaiting-approval': 'Awaiting actual-cost approval',
  'allocation-missing': 'Approved cost; allocation needs review',
};
