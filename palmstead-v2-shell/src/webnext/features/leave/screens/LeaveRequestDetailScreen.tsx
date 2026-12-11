"use client";

import { useState } from 'react';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, ArrowRight, CalendarClock, FileText, Pencil, Send, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { PageHeader } from '@/components/page-header';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { StatusBadge } from '../components/StatusBadge';
import { useSessionStore } from '../../../auth/useSessionStore';
import { useDeletePlannedLeave, useLeaveRequest, useLeaveRequestLogs, useSendPlannedLeave } from '../hooks/useLeaveRequests';
import { useLeaveHolidays } from '../hooks/useLeaveHolidays';
import { existingLeaveClosureDates } from '../lib/existingLeaveClosures';
import { useDownloadLeaveLetterPdf } from '../hooks/useLeaveLetterPdf';
import { leavePlanningDay } from '../lib/leavePlanningDates';
import { fmtLongDate } from '../../../shared/lib/format';

const STATUS_LABEL: Record<string, string> = { planned: 'Planned — not sent yet', pending: 'Pending', approved: 'Approved', declined: 'Declined', rescheduled: 'Reschedule requested' };

function actorLabel(actorKey: string | null, agentKey: string): string {
  if (!actorKey) return 'System';
  return actorKey === agentKey ? 'You' : 'Management';
}

// Real request detail page, rebuilt on the shell's real shadcn components
// -- letter download, the full leave_request_logs status history (which
// nothing read before this), and edit/send/delete while still 'planned'.
export function LeaveRequestDetailScreen() {
  const router = useRouter();
  const { id: requestId } = useParams<{ id: string }>();
  const profile = useSessionStore((s) => s.profile);
  const requestQuery = useLeaveRequest(requestId);
  const request = requestQuery.isSuccess && !requestQuery.isPaused ? requestQuery.data : null;
  const closures = useLeaveHolidays();
  const heldDates = request ? existingLeaveClosureDates(request, closures.isSuccess ? closures.data : undefined) : [];
  const historyQuery = useLeaveRequestLogs(request?.id ?? null);
  const logs = historyQuery.isSuccess && !historyQuery.isPaused ? historyQuery.data : [];
  const downloadLetter = useDownloadLeaveLetterPdf();
  const sendPlanned = useSendPlannedLeave();
  const remove = useDeletePlannedLeave();
  const [actionError, setActionError] = useState<string | null>(null);
  const actionPending = sendPlanned.isPending || remove.isPending;

  const isMine = request && profile && request.agentKey === profile.key;

  if (requestQuery.isPending && !requestQuery.isPaused) {
    return (
      <div>
        <p className="text-sm text-muted-foreground">Loading…</p>
      </div>
    );
  }
  if (!request) {
    return (
      <div>
        <Button asChild variant="ghost" size="sm" className="mb-2">
          <Link href="/dashboard/leave/requests">
            <ArrowLeft />
            My requests
          </Link>
        </Button>
        {requestQuery.isError || requestQuery.isPaused ? (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
            This request could not be verified.
            <Button type="button" variant="outline" onClick={() => void requestQuery.refetch()}>Retry request</Button>
          </div>
        ) : <p className="text-sm text-muted-foreground">Request not found.</p>}
        {actionError && <p role="alert" className="text-sm text-destructive">{actionError}</p>}
      </div>
    );
  }

  const firstDate = request.dates[0] ?? '';
  const lastDate = request.dates[request.dates.length - 1] ?? '';

  return (
    <div>
      <Button asChild variant="ghost" size="sm" className="mb-2">
        <Link href="/dashboard/leave/requests">
          <ArrowLeft />
          My requests
        </Link>
      </Button>

      <PageHeader
        title={`${request.daysCount} day${request.daysCount === 1 ? '' : 's'}`}
        description={`${fmtLongDate(firstDate)}${lastDate !== firstDate ? ` to ${fmtLongDate(lastDate)}` : ''} · ${request.year}${request.requestNo ? ` · ${request.requestNo}` : ''}`}
        action={<StatusBadge status={request.status} />}
      />

      <div className="grid gap-6 xl:grid-cols-12">
        <div className="grid gap-4 self-start xl:col-span-7">
          {heldDates.length > 0 && (
            <Alert variant="destructive">
              <AlertTitle>Leave dates need review</AlertTitle>
              <AlertDescription>
                <p>Company closure: {heldDates.map(fmtLongDate).join(', ')}.</p>
                <p>{isMine && request.status === 'planned'
                  ? 'Edit your dates before sending. Your plan and letter are still saved.'
                  : 'This request needs new dates before approval. The original letter is still available.'}</p>
              </AlertDescription>
            </Alert>
          )}
          {request.autoSubmittedAt && (
            <Alert>
              <AlertDescription>
                Your saved leave plan was sent to Management automatically on {fmtLongDate(leavePlanningDay(new Date(request.autoSubmittedAt)))}.
                Management&apos;s decision and any changes will appear here.
              </AlertDescription>
            </Alert>
          )}
          {request.rescheduleNote && (
            <Alert>
              <AlertDescription>
                <span className="font-medium text-foreground">Note from Management:</span> {request.rescheduleNote}
              </AlertDescription>
            </Alert>
          )}

          <Card>
            <CardContent className="grid gap-4 pt-6">
              {request.status === 'approved' && !request.deductQuota && <p className="text-sm text-muted-foreground">Not counted against the annual quota (Management&apos;s call).</p>}
              {actionError && <p role="alert" className="text-sm text-destructive">{actionError}</p>}
              <div className="flex flex-wrap gap-2">
                {request.letterText && (
                  <Button variant="outline" disabled={downloadLetter.isPending} onClick={() => downloadLetter.mutate(request)}>
                    <FileText />
                    {downloadLetter.isPending ? 'Preparing…' : 'Leave request letter'}
                  </Button>
                )}
                {isMine && request.status === 'planned' && (
                  <>
                    <Button asChild variant="outline">
                      <Link href={`/dashboard/leave/requests/${request.id}/edit`} inert={actionPending}>
                        <Pencil />
                        Edit dates
                      </Link>
                    </Button>
                    <Button disabled={actionPending || heldDates.length > 0} onClick={() => {
                      setActionError(null);
                      sendPlanned.mutate(request.id, { onError: (error) => {
                        if (error && typeof error === 'object' && 'code' in error && error.code === 'PLV01') {
                          setActionError('A closure was added to these dates. Edit the dates before sending.');
                          void closures.refetch();
                        } else {
                          setActionError('Sending was not confirmed. Check the current status before trying again.');
                        }
                      } });
                    }}>
                      <Send />
                      {sendPlanned.isPending ? 'Sending…' : 'Send to Management now'}
                    </Button>
                    <ConfirmDialog
                      trigger={
                        <Button variant="destructive" disabled={actionPending}>
                          <Trash2 />
                          Delete
                        </Button>
                      }
                      title="Delete this planned leave?"
                      description="This can't be undone."
                      confirmLabel="Delete"
                      onConfirm={async () => {
                        setActionError(null);
                        try {
                          await remove.mutateAsync(request.id);
                          router.push('/dashboard/leave/requests');
                        } catch {
                          setActionError('Deletion was not confirmed. Check the current status before trying again.');
                        }
                      }}
                    />
                  </>
                )}
                {isMine && request.status === 'rescheduled' && (
                  <Button asChild>
                    <Link href={`/dashboard/leave/requests/${request.id}/edit`}>
                      <CalendarClock />
                      Choose replacement dates
                    </Link>
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="xl:col-span-5">
          <Card>
            <CardHeader>
              <CardTitle>History</CardTitle>
            </CardHeader>
            <CardContent>
              {historyQuery.isError || historyQuery.isPaused ? (
                <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
                  Request history could not be loaded.
                  <Button type="button" variant="outline" onClick={() => void historyQuery.refetch()}>Retry history</Button>
                </div>
              ) : historyQuery.isPending ? (
                <p role="status" className="text-sm text-muted-foreground">Loading history…</p>
              ) : logs.length === 0 && <p className="text-sm text-muted-foreground">No history yet.</p>}
              <div className="grid gap-4">
                {logs.map((log) => (
                  <div key={log.id} className="flex gap-3 border-l-2 pl-3">
                    <div className="grid gap-0.5">
                      <div className="text-sm font-medium">
                        {log.fromStatus ? (
                          <>
                            {STATUS_LABEL[log.fromStatus] ?? log.fromStatus} <ArrowRight className="inline size-3" aria-hidden="true" /> {STATUS_LABEL[log.toStatus] ?? log.toStatus}
                          </>
                        ) : (
                          <>Created as {STATUS_LABEL[log.toStatus] ?? log.toStatus}</>
                        )}
                        <span className="font-normal text-muted-foreground"> · {actorLabel(log.actorKey, request.agentKey)}</span>
                      </div>
                      {log.note && <div className="text-sm text-muted-foreground italic">&ldquo;{log.note}&rdquo;</div>}
                      <div className="text-xs text-muted-foreground">{new Date(log.createdAt).toLocaleString()}</div>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
