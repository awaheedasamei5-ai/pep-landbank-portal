"use client";

import { useRef, useState } from 'react';
import type { LeaveRequest } from '../../../types/domain';
import { plannedLeaveSendState } from '../lib/plannedLeaveSend';
import { useLeaveHolidays } from './useLeaveHolidays';
import { useSendPlannedLeave } from './useLeaveRequests';

export function usePlannedLeaveSend(request: LeaveRequest | null | undefined) {
  const calendar = useLeaveHolidays();
  const { mutateAsync, isPending } = useSendPlannedLeave();
  const running = useRef(false);
  const [checking, setChecking] = useState(false);
  const [failure, setFailure] = useState<{ id: string; message: string; review?: boolean } | null>(null);
  const state = request ? plannedLeaveSendState(request, calendar.isSuccess && !calendar.isPaused ? calendar.data : undefined) : null;
  const currentFailure = failure?.id === request?.id ? failure : null;
  const review = !!currentFailure?.review || state?.block === 'closure' || state?.block === 'expired' || state?.block === 'invalid';
  const message = currentFailure?.message ?? (state?.block === 'closure'
    ? 'Company closure: ' + state.heldDates.join(', ') + '. Edit your dates before sending. Your plan and letter are still saved.'
    : state?.block === 'expired'
      ? 'The start date has passed. Choose new dates. Your plan and letter are still saved.'
      : state?.block === 'invalid'
        ? 'Review your leave dates before sending. Your plan and letter are still saved.'
      : state?.block === 'calendar'
        ? calendar.isPaused ? 'Reconnect to check the leave calendar.' : calendar.isFetching ? 'Checking the leave calendar…' : 'The leave calendar could not be checked.'
        : null);

  async function send() {
    if (!request || !state || state.block || review || isPending || running.current) return;
    running.current = true;
    setChecking(true);
    setFailure(null);
    try {
      const fresh = await calendar.refetch({ cancelRefetch: false });
      const next = plannedLeaveSendState(request, fresh.isSuccess && !fresh.isPaused ? fresh.data : undefined);
      if (next.block) return;
      await mutateAsync(request.id);
    } catch (error: unknown) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'PLV01') {
        setFailure({ id: request.id, message: 'A closure was added to these dates. Edit your dates before sending. Your plan and letter are still saved.', review: true });
        void calendar.refetch();
      } else {
        setFailure({ id: request.id, message: 'Sending was not confirmed. Check the current status before trying again.' });
      }
    } finally {
      running.current = false;
      setChecking(false);
    }
  }

  return {
    state, review, message, send,
    pending: checking || isPending,
    canSend: !!state && !state.block && !review && !checking && !isPending,
    canRetryCalendar: state?.block === 'calendar' && !calendar.isPaused && !calendar.isFetching,
    retryCalendar: () => void calendar.refetch(),
  };
}
