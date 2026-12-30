import type { SupabaseClient } from '@supabase/supabase-js';
import type { SveDayReport } from '../../../types/domain';
import { readCompleteRows } from '../../../shared/lib/scopedEngagementRead.ts';

export type SveDayReportSummary = Pick<SveDayReport, 'id' | 'visitDate' | 'status' | 'sentAt' | 'reportPdfPath'> & {
  scheduledClientCount: number;
};

type SummaryRow = {
  id: string;
  visit_date: string;
  status: SveDayReport['status'];
  sent_at: string | null;
  report_pdf_path: string | null;
  scheduled_client_count: number;
};

export const SVE_DAY_REPORT_SUMMARY_COLUMNS = 'id,visit_date,status,sent_at,report_pdf_path,scheduled_client_count';

export function mapSveDayReportSummary(report: SveDayReport): SveDayReportSummary {
  return {
    id: report.id, visitDate: report.visitDate, status: report.status,
    sentAt: report.sentAt, reportPdfPath: report.reportPdfPath,
    scheduledClientCount: report.entries.length,
  };
}

export async function readSveDayReportSummaries(
  client: Pick<SupabaseClient, 'from'>,
  canManage: boolean,
  signal?: AbortSignal,
): Promise<SveDayReportSummary[]> {
  // The invoker view calculates the saved entry count inside the database.
  // Do not fetch narrative, contact or review data for archive rows.
  let previousDate: string | undefined;
  const rows = await readCompleteRows<SummaryRow>(async (offset, limit) => {
    signal?.throwIfAborted();
    let query = client.from('sve_day_report_index').select(SVE_DAY_REPORT_SUMMARY_COLUMNS, { count: 'exact' });
    if (!canManage) query = query.eq('status', 'sent');
    const request = query.order('visit_date', { ascending: false }).order('id').range(offset, offset + limit - 1);
    const { data, error, count } = await (signal ? request.abortSignal(signal) : request);
    signal?.throwIfAborted();
    if (error || !Array.isArray(data)) throw new Error('The complete day report archive could not be loaded. Please retry.');
    return { rows: data, total: count };
  }, (row) => {
    // There is one saved day report per visit date, enforced by its unique
    // database index. Decline duplicates/reordered pages rather than show a
    // plausible but incomplete archive.
    const valid = typeof row.id === 'string' && typeof row.visit_date === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(row.visit_date) &&
      (previousDate === undefined || row.visit_date < previousDate) &&
      (row.status === 'sent' || (canManage && row.status === 'draft')) &&
      (row.sent_at === null || typeof row.sent_at === 'string') &&
      (row.report_pdf_path === null || typeof row.report_pdf_path === 'string') &&
      Number.isSafeInteger(row.scheduled_client_count) && row.scheduled_client_count >= 0;
    previousDate = row.visit_date;
    return valid;
  });
  signal?.throwIfAborted();
  return rows.map(row => ({
    id: row.id, visitDate: row.visit_date, status: row.status,
    sentAt: row.sent_at, reportPdfPath: row.report_pdf_path,
    scheduledClientCount: row.scheduled_client_count,
  }));
}
