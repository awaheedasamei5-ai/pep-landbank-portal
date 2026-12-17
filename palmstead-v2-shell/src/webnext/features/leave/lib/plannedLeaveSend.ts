import type { LeaveHoliday, LeaveRequest } from '../../../types/domain';
import { existingLeaveClosureDates } from './existingLeaveClosures';
import { exactLeaveCalendarDays, leavePlanningDay, scheduledLeaveSubmission } from './leavePlanningDates';

export function plannedLeaveSendState(
  request: Pick<LeaveRequest, 'dates' | 'isEmergency' | 'status'>,
  verifiedCalendar: readonly Pick<LeaveHoliday, 'holidayDate'>[] | undefined,
  today = leavePlanningDay(),
) {
  const submission = scheduledLeaveSubmission(request.dates, today);
  const heldDates = existingLeaveClosureDates(request, verifiedCalendar);
  const firstDate = exactLeaveCalendarDays(request.dates)[0] ?? '';
  const block = request.status !== 'planned' ? 'changed'
    : !submission || exactLeaveCalendarDays(request.dates).length !== request.dates.length ? 'invalid'
    : submission.state === 'expired' ? 'expired'
    : heldDates.length ? 'closure'
    : !verifiedCalendar ? 'calendar'
    : null;
  return { firstDate, submission, heldDates, block };
}
