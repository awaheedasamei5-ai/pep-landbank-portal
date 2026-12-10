"use client";

import { useQuery } from "@tanstack/react-query";

import { requireSupabase } from "@/lib/supabase.client";
import { loadSiteVisitAttendanceLeave } from "@/webnext/features/attendance/lib/loadSiteVisitAttendanceLeave";

function isCalendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function useScheduleLeave(viewer: string | undefined, staffKey: string | undefined, from: string, to: string) {
  return useQuery({
    queryKey: ["leaveRequests", viewer, "operations-approved-dates", staffKey, from, to],
    enabled: Boolean(viewer && staffKey),
    retry: false,
    refetchInterval: 30_000,
    queryFn: async ({ signal }) => {
      if (!viewer || !staffKey || !isCalendarDate(from) || !isCalendarDate(to) || from > to)
        throw new Error("Could not verify the leave calendar range.");
      const db = requireSupabase();
      const [annual, visits] = await Promise.all([
        db.from("leave_requests").select("dates", { count: "exact" })
          .eq("agent_key", staffKey).eq("status", "approved")
          .gte("year", Number(from.slice(0, 4))).lte("year", Number(to.slice(0, 4)))
          .limit(500).abortSignal(signal),
        loadSiteVisitAttendanceLeave(from, to, staffKey),
      ]);
      if (annual.error || !Array.isArray(annual.data) || annual.data.length !== annual.count)
        throw new Error("Approved leave could not be verified.");
      const dates = new Set<string>();
      for (const row of annual.data) {
        if (!Array.isArray(row.dates) || row.dates.length === 0 || !row.dates.every(isCalendarDate))
          throw new Error("An approved leave date could not be verified.");
        for (const day of row.dates) if (day >= from && day <= to) dates.add(day);
      }
      for (const row of visits) {
        if (row.staff_key !== staffKey || !isCalendarDate(row.leave_date) || row.leave_date < from || row.leave_date > to)
          throw new Error("Approved Site Visit leave could not be verified.");
        dates.add(row.leave_date);
      }
      return [...dates].sort();
    },
  });
}
