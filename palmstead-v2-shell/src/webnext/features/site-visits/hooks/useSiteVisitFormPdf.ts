"use client";

import { useMutation } from '@tanstack/react-query';
import { loadImageAsDataUri } from '../../../shared/lib/image';
import { useSessionStore } from '../../../auth/useSessionStore';
import { useLogDownload } from '../../../shared/hooks/useLogDownload';
import { requireSupabase } from '@/lib/supabase.client';
import { mapSiteVisitRow } from '../../../data/mappers';
import type { SiteVisit } from '../../../types/domain';

// Master Spec 9.3's own confirmation requirement ("show confirmation with
// date, time, client and logistics") plus v1's real behavior of attaching
// this exact PDF to the staff notify message (index.html:16255-16257) --
// here it's a plain download the staff member can keep/forward themselves.
export function useDownloadSiteVisitFormPdf({ verifyFresh = false } = {}) {
  const profile = useSessionStore((s) => s.profile);
  const demoMode = useSessionStore((s) => s.demoMode);
  const logDownload = useLogDownload();
  return useMutation({
    mutationFn: async (rec: SiteVisit) => {
      const [pdf, logo, record] = await Promise.all([
        import('../lib/siteVisitFormPdf'),
        loadImageAsDataUri('/trulander-logo.png', AbortSignal.timeout(1800)).catch(() => null),
        (async () => {
          if (!verifyFresh || demoMode) return rec;
          const { data, error } = await requireSupabase().from('site_visits').select('*').eq('id',rec.id).is('deleted_at',null).maybeSingle();
          if (error || !data || data.id!==rec.id) throw new Error('The current visit could not be verified.');
          return mapSiteVisitRow(data);
        })(),
      ]);
      const doc = pdf.buildSiteVisitFormPdf(record, logo, profile?.name);
      const filename = pdf.siteVisitFormFilename(record.name);
      doc.save(filename);
      logDownload(filename, 'pdf', doc.output('datauristring'));
    },
  });
}