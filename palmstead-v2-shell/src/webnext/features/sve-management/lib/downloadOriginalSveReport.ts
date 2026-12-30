import type { SupabaseClient } from '@supabase/supabase-js';
import type { SveDayReport } from '../../../types/domain';

type Archive = Pick<SveDayReport, 'id' | 'visitDate' | 'status' | 'reportPdfPath'>;

/** Read only the exact published archive, never a mutable same-day draft. */
export async function downloadOriginalSveReport(
  client: Pick<SupabaseClient, 'rpc' | 'from' | 'storage'>,
  selected: Archive,
  actorIsCurrent: () => boolean,
) {
  if (selected.status !== 'sent' || !selected.id) throw new Error('This report is not published.');
  async function readArchive() {
    if (!actorIsCurrent()) throw new Error('Report access changed. Please reopen the report.');
    const access = await client.rpc('has_permission', { p_key: 'site_visit_experience.view_reports' });
    if (access.error || access.data !== true || !actorIsCurrent()) throw new Error('You do not have permission to download this report.');
    const { data, error } = await client.from('sve_day_reports')
      .select('id,visit_date,report_pdf_path').eq('id', selected.id).eq('status', 'sent').maybeSingle();
    if (error || !data || data.id !== selected.id || data.visit_date !== selected.visitDate ||
      !data.report_pdf_path || (selected.reportPdfPath && data.report_pdf_path !== selected.reportPdfPath) ||
      !actorIsCurrent()) throw new Error('Could not verify the original published PDF. Reopen the report or ask Management for access.');
    return data.report_pdf_path as string;
  }
  const path = await readArchive();
  const { data: blob, error } = await client.storage.from('sve-reports').download(path);
  if (error || !blob || !blob.size || !actorIsCurrent()) throw new Error('Could not retrieve the original published PDF. Please retry or ask Management for access.');
  return {
    blob,
    filename: `SVE_Report_${selected.visitDate}.pdf`,
    verify: async () => {
      if (await readArchive() !== path) throw new Error('The published archive changed. Please reopen the report.');
    },
  };
}
