"use client";

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { requireSupabase } from '@/lib/supabase.client';
import { useSessionStore } from '../../../auth/useSessionStore';
import { mapLeadRow } from '../../../data/mappers';
import { readCompleteRows } from '../../../shared/lib/scopedEngagementRead';
import { groupLeadsByClient } from '../lib/groupClients';

// Directory and the nested Customer 360 drawer share one complete register.
// Keep the existing full-record shape for the drawer/dossier (a projected
// row would silently lose KYC and document fields). Do not broaden RLS.
export function useClients() {
  const profile = useSessionStore((s) => s.profile);
  const demoMode = useSessionStore((s) => s.demoMode);
  const isMgr = profile?.role === 'manager';
  const enabled = !!profile?.key && !!profile.active && (isMgr || profile.role === 'agent');
  const register = useQuery({
    queryKey: [isMgr ? 'leadsAll' : 'leads', profile?.key, profile?.role, demoMode, 'complete-client-register'],
    enabled,
    queryFn: async ({ signal }) => {
      if (!profile?.key || !enabled) throw new Error('The client register is unavailable.');
      const rows = await readCompleteRows(async (offset, limit) => {
        let query = requireSupabase().from('leads').select('*', { count: 'exact' }).is('deleted_at', null);
        if (!isMgr) query = query.eq('agent_key', profile.key);
        const { data, count, error } = await query.order('name').order('id').range(offset, offset + limit - 1).abortSignal(signal);
        if (error || !Array.isArray(data)) throw new Error('The client register could not be checked.');
        return { rows: data, total: count };
      }, (row) => typeof row.id === 'string' && typeof row.name === 'string' &&
        typeof row.agent_key === 'string' && row.deleted_at == null &&
        (isMgr || row.agent_key === profile.key));
      return rows.map(mapLeadRow);
    },
    retry: false,
  });
  const leads = enabled && register.isSuccess ? register.data : undefined;
  const clients = useMemo(() => leads ? groupLeadsByClient(leads) : undefined, [leads]);
  return { ...register, data: clients, leads };
}
