"use client";

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { getDataSource } from '../../../data/source';
import { useSessionStore } from '../../../auth/useSessionStore';

export interface LogCallInput {
  leadId: string;
  client: string;
  action: string;
  outcome: string | null;
  method: string | null;
  note: string | null;
  follow: string | null;
  callTiming?: { startedAt: string; endedAt: string };
}

export function useLogCall() {
  const demoMode = useSessionStore((s) => s.demoMode);
  const profile = useSessionStore((s) => s.profile);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: LogCallInput) => {
      if (!profile) throw new Error('Not signed in');
      return getDataSource(demoMode).activityLog.logCall({
        agentKey: profile.key,
        agentName: profile.name,
        client: input.client,
        leadId: input.leadId,
        action: input.action,
        outcome: input.outcome,
        method: input.method,
        note: input.note,
        follow: input.follow,
        callTiming: input.callTiming,
      });
    },
    onSuccess: (_row, input) => {
      queryClient.invalidateQueries({ queryKey: ['scopedActivityAll'] });
      queryClient.invalidateQueries({ queryKey: ['clientRelatedData'] });
      queryClient.invalidateQueries({ queryKey: ['activityForLead', input.leadId] });
    },
  });
}
