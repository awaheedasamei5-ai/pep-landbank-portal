import type { SupabaseClient } from '@supabase/supabase-js';

type OpenPunch = { id: string; staffKey: string; workDate: string; signInAt: string | null; signOutAt: string | null };
type CheckoutCandidate = Pick<OpenPunch, 'id' | 'staffKey' | 'workDate'> & { signInAt: string; signOutAt: string };

// Ghana has no seasonal offset. The configured shift-end time belongs to
// the Ghana work date, not the device's local calendar.
export function forgottenCheckoutCandidate(
  row: OpenPunch, staffKey: string, today: string, workEndTime: string,
): CheckoutCandidate | null {
  if (!staffKey || row.staffKey !== staffKey || !row.signInAt || row.signOutAt ||
      !/^\d{4}-\d{2}-\d{2}$/.test(row.workDate) || row.workDate >= today) return null;
  const time = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d(?:\.\d+)?)?$/.exec(workEndTime);
  if (!time) return null;
  const end = new Date(`${row.workDate}T${time[1]}:${time[2]}:00.000Z`);
  const start = new Date(row.signInAt);
  if (!Number.isFinite(end.getTime()) || !Number.isFinite(start.getTime()) ||
      end.toISOString().slice(0, 10) !== row.workDate || start.toISOString().slice(0, 10) !== row.workDate ||
      end <= start) return null;
  return { id: row.id, staffKey, workDate: row.workDate, signInAt: row.signInAt, signOutAt: end.toISOString() };
}

/** Only fill the checkout if the same shift is still open at update time. */
export async function saveForgottenCheckout(db: SupabaseClient, target: CheckoutCandidate): Promise<boolean> {
  const { data, error } = await db.from('attendance_log').update({ sign_out_at: target.signOutAt })
    .eq('id', target.id).eq('staff_key', target.staffKey).eq('work_date', target.workDate)
    .eq('sign_in_at', target.signInAt).is('sign_out_at', null)
    .select('id,sign_out_at').maybeSingle();
  if (error) throw error;
  return data?.id === target.id && Date.parse(data.sign_out_at) === Date.parse(target.signOutAt);
}
