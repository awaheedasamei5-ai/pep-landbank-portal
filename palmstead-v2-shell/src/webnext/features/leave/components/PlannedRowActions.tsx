"use client";

import { useState } from 'react';

import Link from 'next/link';
import { PlannedLeaveSendHint } from './PlannedLeaveSendHint';
import { usePlannedLeaveSend } from '../hooks/usePlannedLeaveSend';
import { Pencil, Send, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { useDeletePlannedLeave } from '../hooks/useLeaveRequests';
import type { LeaveRequest } from '../../../types/domain';

// Row actions for a still-'planned' draft: send to Management now, or
// delete outright. Used as LeaveRequestsDataTable's actionSlot wherever
// planned drafts are listed.
export function PlannedRowActions({ request }: { request: LeaveRequest }) {
  const action = usePlannedLeaveSend(request);
  const remove = useDeletePlannedLeave();
  const [actionError, setActionError] = useState<string | null>(null);
  const actionPending = action.pending || remove.isPending;
  if (request.status !== 'planned') return null;
  return (
    <>
      {action.review ? <Button asChild variant="ghost" size="sm">
        <Link href={`/dashboard/leave/requests/${request.id}/edit`}><Pencil />Edit dates</Link>
      </Button> : <Button variant="ghost" size="icon-sm" aria-label="Send to Management now" disabled={actionPending || !action.canSend} onClick={action.send}>
        <Send />
      </Button>}
      <ConfirmDialog
        trigger={
          <Button variant="ghost" size="icon-sm" aria-label="Delete request" disabled={actionPending}>
            <Trash2 />
          </Button>
        }
        title="Delete this planned leave?"
        description="This can't be undone."
        confirmLabel="Delete"
        onConfirm={async () => {
          setActionError(null);
          try {
            await remove.mutateAsync(request.id);
          } catch {
            setActionError('Deletion was not confirmed. Check the current status before trying again.');
          }
        }}
      />
      {action.message && <div className="max-w-52 whitespace-normal text-left"><PlannedLeaveSendHint action={action} /></div>}
      {actionError && <span role="alert" className="text-xs text-destructive">{actionError}</span>}
    </>
  );
}
