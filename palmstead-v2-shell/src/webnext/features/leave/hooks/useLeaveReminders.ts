"use client";

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSessionStore } from '../../../auth/useSessionStore';
import { getDataSource } from '../../../data/source';

export function useLeaveReminderHealth() {
  const profile = useSessionStore((state) => state.profile);
  return useQuery({
    queryKey: ['leaveReminderHealth', profile?.key],
    queryFn: () => getDataSource().leaveRequests.reminderHealth(),
    enabled: profile?.role === 'manager',
    retry: false,
    refetchInterval: 30_000,
  });
}

export function useRetryFailedLeaveReminder() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => getDataSource().leaveRequests.retryFailedReminder(id),
    // The server may have saved the queue change even if its response was lost.
    onSettled: () => client.invalidateQueries({ queryKey: ['leaveReminderHealth'] }),
  });
}
