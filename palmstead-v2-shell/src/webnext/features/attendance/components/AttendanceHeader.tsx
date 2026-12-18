"use client";

import { ArrowLeft } from 'lucide-react';
import { ATTENDANCE_TIME_ZONE, formatAttendanceClock } from '../lib/attendanceGeo';

export function AttendanceHeader({ currentTime, onBack }: { currentTime: Date; onBack: () => void }) {
  return (
    <div className="relative flex flex-col items-center px-6 pb-2 pt-10">
      <button type="button" onClick={onBack} aria-label="Back to Attendance" className="absolute left-6 top-8 flex h-10 w-10 items-center justify-center rounded-xl border border-border bg-card text-muted-foreground shadow-lg active:scale-90">
        <ArrowLeft size={20} />
      </button>
      <div className="text-center">
        <p className="mb-0.5 text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
          {currentTime.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: ATTENDANCE_TIME_ZONE }).toUpperCase()} · Ghana time
        </p>
        <p className="text-4xl font-semibold tracking-tighter tabular-nums text-foreground">
          {formatAttendanceClock(currentTime)}
        </p>
      </div>
    </div>
  );
}
