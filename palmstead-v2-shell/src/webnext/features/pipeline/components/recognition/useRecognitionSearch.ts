"use client";

import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getSupabaseClient } from '../../../../data/client';
import { recognitionNamePattern, type RecognitionLead } from './recognition';

export function useRecognitionSearch(viewer: string, role: string | undefined, owner: string, input: string, enabled: boolean) {
  const query = input.trim().slice(0, 70).replace(/\s+/g, ' ');
  const [settled, setSettled] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setSettled(query), 160);
    return () => clearTimeout(timer);
  }, [query]);
  // Search is a bounded projection. SQL pattern characters from typed names
  // are never interpolated as wildcards. The owner predicate and RLS both apply.
  const eligible = !!viewer && !!owner && enabled && recognitionNamePattern(query) !== null;
  const settledNow = query === settled;
  const result = useQuery({
    queryKey: ['leads', viewer, 'recognition', role, owner, settled],
    enabled: eligible && settledNow,
    retry: false,
    staleTime: 20_000,
    queryFn: async ({ signal }): Promise<RecognitionLead[]> => {
      const pattern = recognitionNamePattern(settled);
      if (!pattern || !owner || !viewer) return [];
      const db = getSupabaseClient();
      if (!db) throw new Error('Pipeline search is not connected.');
      const { data, error } = await db.from('leads').select('id,name,contact,agent_key,client_no,plot_type,date_added')
        .eq('agent_key', owner).is('deleted_at', null).ilike('name', pattern)
        .order('name').order('id').limit(24).abortSignal(signal);
      if (error) throw error;
      return (data ?? []).filter((row) => row.agent_key === owner).map((row) => ({
        id: row.id, name: row.name ?? '', contact: row.contact ?? '', agent: row.agent_key,
        clientNo: row.client_no, plotType: row.plot_type, date: row.date_added,
      }));
    },
  });
  const rows = eligible && settledNow && result.isSuccess ? result.data : undefined;
  return {
    rows,
    refine: (rows?.length ?? 0) >= 24,
    checking: eligible && (!settledNow || result.isFetching),
    unavailable: eligible && settledNow && result.isError,
  };
}
