"use client";

import { useState } from 'react';

import { Send, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { useDeletePlannedLeave, useSendPlannedLeave } from '../hooks/useLeaveRequests';
import type { LeaveRequest } from '../../../types/domain';

// Row actions for a still-'planned' draft: send to Management now, or
// delete outright. Used as LeaveRequestsDataTable's actionSlot wherever
// planned drafts are listed.
export function PlannedRowActions({ request }: { request: LeaveRequest }) {
  const sendPlanned = useSendPlannedLeave();
  const remove = useDeletePlannedLeave();
  const [actionError, setActionError] = useState<string | null>(null);
  const actionPending = sendPlanned.isPending || remove.isPending;
  if (request.status !== 'planned') return null;
  return (
    <>
      <Button variant="ghost" size="icon-sm" aria-label="Send to Management now" disabled={actionPending} onClick={() => {
        setActionError(null);
        sendPlanned.mutate(request.id, { onError: () => setActionError('Sending was not confirmed. Check the current status before trying again.') });
      }}>
        <Send />
      </Button>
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
      {actionError && <span role="alert" className="text-xs text-destructive">{actionError}</span>}
    </>
  );
}
