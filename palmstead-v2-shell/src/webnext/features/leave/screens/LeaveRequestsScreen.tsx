"use client";

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { PageHeader } from '@/components/page-header';
import { useSessionStore } from '../../../auth/useSessionStore';
import { useLeaveRequests } from '../hooks/useLeaveRequests';
import { LeaveRequestsDataTable } from '../components/LeaveRequestsDataTable';
import { PlannedRowActions } from '../components/PlannedRowActions';
import type { LeaveRequest } from '../../../types/domain';

const ALL_STATUSES: LeaveRequest['status'][] = ['planned', 'pending', 'approved', 'declined', 'rescheduled'];
const STATUS_FILTER_LABEL: Record<LeaveRequest['status'], string> = {
  planned: 'Planned',
  pending: 'Pending',
  approved: 'Approved',
  declined: 'Declined',
  rescheduled: 'Rescheduled',
};

// Real filterable history page, rebuilt on the shell's real shadcn Select
// + Table (Shreyasmark1/leave-management-system's ApprovalsView filter
// pattern, adapted to a single-user "my requests" view).
export function LeaveRequestsScreen() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedStatus = searchParams.get('status');
  const statusFilter = ALL_STATUSES.find((status) => status === requestedStatus) ?? 'all';
  const yearFilter = searchParams.get('year') ?? 'all';

  const profile = useSessionStore((s) => s.profile);
  const myKey = profile?.key ?? '';
  const requests = useLeaveRequests();
  const unavailable = requests.isError || requests.isPaused;
  const verified = requests.isSuccess && !unavailable;
  const all = verified ? requests.data : [];
  const mine = all.filter((r) => r.agentKey === myKey);
  const years = Array.from(new Set([...mine.map((r) => String(r.year)), ...(/^\d{4}$/.test(yearFilter) ? [yearFilter] : [])])).sort().reverse();

  let filtered = mine;
  if (statusFilter !== 'all') filtered = filtered.filter((r) => r.status === statusFilter);
  if (yearFilter !== 'all') filtered = filtered.filter((r) => String(r.year) === yearFilter);
  filtered = filtered.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  function setParam(key: string, value: string) {
    const next = new URLSearchParams(searchParams.toString());
    if (value === 'all') next.delete(key);
    else next.set(key, value);
    router.push(`/dashboard/leave/requests${next.toString() ? `?${next.toString()}` : ''}`);
  }

  return (
    <div>
      <Button asChild variant="ghost" size="sm" className="mb-2">
        <Link href="/dashboard/leave">
          <ArrowLeft />
          Dashboard
        </Link>
      </Button>
      <PageHeader title="My requests" description={verified ? `${filtered.length} request${filtered.length === 1 ? '' : 's'}${statusFilter !== 'all' ? ` · ${STATUS_FILTER_LABEL[statusFilter]}` : ''}` : 'Track your planned and submitted leave.'} />

      <div className="mb-4 flex flex-wrap gap-2">
        <Select value={statusFilter} onValueChange={(v) => setParam('status', v)}>
          <SelectTrigger className="w-44">
            <SelectValue placeholder="All statuses" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            {ALL_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {STATUS_FILTER_LABEL[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={yearFilter} onValueChange={(v) => setParam('year', v)}>
          <SelectTrigger className="w-32">
            <SelectValue placeholder="All years" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All years</SelectItem>
            {years.map((y) => (
              <SelectItem key={y} value={y}>
                {y}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <Card>
        <CardContent>
          {unavailable ? (
            <div role="alert" className="flex flex-wrap items-center gap-3 py-6 text-sm">
              {requests.isPaused ? 'Reconnect to verify your leave requests.' : 'Your leave requests could not be verified.'}
              <Button type="button" size="sm" variant="outline" disabled={requests.isFetching || requests.isPaused}
                onClick={() => void requests.refetch()}>Retry requests</Button>
            </div>
          ) : !verified ? (
            <p className="py-6 text-center text-sm text-muted-foreground">Loading…</p>
          ) : (
            <LeaveRequestsDataTable requests={filtered} actionSlot={(r) => <PlannedRowActions request={r} />} emptyMessage="No matching requests." />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
