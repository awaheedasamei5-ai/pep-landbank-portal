import type { SveDayReport } from '../../../types/domain';
import { reviewIsAnswered } from './sveReviewDigest';

type ReportFields = Pick<SveDayReport, 'entries' | 'siteSummary' | 'dayReview'>;
type Attendance = Record<string, 'attended' | 'no-show' | 'unconfirmed' | 'cancelled'>;

export function svePublishReadiness(report: ReportFields, attendance: Attendance): string | null {
  if (report.entries.length === 0) return 'Add at least one site visit to the day report.';
  if (report.entries.some((entry) => !['attended', 'no-show'].includes(attendance[entry.siteVisitId] ?? 'unconfirmed'))) {
    return 'Confirm attendance for every client in Client feedback.';
  }
  if (report.entries.some((entry) => attendance[entry.siteVisitId] === 'attended' && !reviewIsAnswered(entry.managerReview))) {
    return 'Review every client who attended. A no-show does not need a visit assessment.';
  }
  if (!report.siteSummary?.trim()) return 'Add the site manager’s summary of the day.';
  if (!report.dayReview.siteReadiness?.trim() || !report.dayReview.operationalChallenges?.trim() || !report.dayReview.nextActions?.trim()) {
    return 'Complete the site conditions, operational challenges, and follow-up plan.';
  }
  return null;
}

