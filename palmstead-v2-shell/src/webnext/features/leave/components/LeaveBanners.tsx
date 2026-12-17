"use client";

import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { PlannedLeaveSendHint } from './PlannedLeaveSendHint';
import { usePlannedLeaveSend } from '../hooks/usePlannedLeaveSend';
import { BellRing } from 'lucide-react';
import { Alert, AlertAction, AlertDescription } from '@/components/ui/alert';
import { SubmitButton } from '@/components/submit-button';
import { useConfirmLeaveUsed } from '../hooks/useLeaveRequests';
import type { LeaveRequest } from '../../../types/domain';
import { leaveErrorMessage } from '../lib/leaveErrors';

export function DueSoonBanner({ request }: { request: LeaveRequest }) {
  const action = usePlannedLeaveSend(request);
  return (
    <Alert>
      <BellRing />
      <AlertDescription>
        {action.review ? 'Your planned leave needs review.' : `Your planned leave starting ${action.state?.firstDate} is due for automatic submission.`}
        <PlannedLeaveSendHint action={action} />
      </AlertDescription>
      <AlertAction>
        {action.review ? <Button asChild size="sm" variant="outline">
          <Link href={`/dashboard/leave/requests/${request.id}/edit`}>Edit dates</Link>
        </Button> : <SubmitButton size="sm" disabled={!action.canSend} loading={action.pending} onClick={action.send}>
          Send now
        </SubmitButton>}
      </AlertAction>
    </Alert>
  );
}

export function UsageConfirmationBanner({ request }: { request: LeaveRequest }) {
  const confirmUsed = useConfirmLeaveUsed();
  const firstDate = request.dates[0] ?? '';
  const lastDate = request.dates[request.dates.length - 1] ?? '';
  return (
    <Alert>
      <BellRing />
      <AlertDescription>
        Did you take your approved leave ({firstDate}
        {lastDate !== firstDate ? ` to ${lastDate}` : ''})? Confirm it to record the leave as taken. These days are already reserved and will not be deducted again.
        {confirmUsed.isError && <p role="alert" className="mt-2 text-destructive">{leaveErrorMessage(confirmUsed.error)}</p>}
      </AlertDescription>
      <AlertAction>
        <SubmitButton size="sm" loading={confirmUsed.isPending} onClick={() => confirmUsed.mutate(request)}>
          Yes, I took it
        </SubmitButton>
      </AlertAction>
    </Alert>
  );
}
