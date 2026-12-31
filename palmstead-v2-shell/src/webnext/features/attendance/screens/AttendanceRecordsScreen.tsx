"use client";

import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { PageHeader } from '@/components/page-header';
import { useSessionStore } from '../../../auth/useSessionStore';
import { useGhanaAttendanceDay } from '../hooks/useGhanaAttendanceDay';
import { useAttendanceManagement } from '../hooks/useAttendanceManagement';
import { useAttendanceTimingPolicies } from '../hooks/useAttendanceTimingPolicies';
import { AttendanceRecordsTable } from '../components/AttendanceRecordsTable';

export function AttendanceRecordsScreen() {
  const profile = useSessionStore((state) => state.profile);
  if (profile?.role !== 'manager' || !profile.active) {
    return <p role="status">Only active Management accounts can open this Attendance page.</p>;
  }
  return <ManagementBody key={profile.key} />;
}

function ManagementBody() {
  const today = useGhanaAttendanceDay();
  const mgmt = useAttendanceManagement(undefined, today);
  const profile = useSessionStore((state) => state.profile);
  const timing = useAttendanceTimingPolicies(profile?.key);

  return (
    <div>
      <Button asChild variant="ghost" size="sm" className="mb-2">
        <Link href="/dashboard/attendance/management">
          <ArrowLeft />
          Management
        </Link>
      </Button>
      <PageHeader title="Attendance records" description="Search, filter, correct, or delete any record from the last 30 days." />
      <Card>
        <CardContent>
          {mgmt.recentUnavailable ? <div className="space-y-3 py-4">
            <p role="alert">Attendance history could not be verified. No partial records are shown.</p>
            <Button variant="outline" onClick={mgmt.retryRecent}>Retry records</Button>
          </div> : !mgmt.recentVerified ? <p role="status" className="py-4 text-muted-foreground">Loading attendance history…</p>
            : <AttendanceRecordsTable records={mgmt.recent30} timingHistory={timing.isSuccess && !timing.isPaused ? timing.data : undefined} onCorrect={mgmt.correctRecord} onRemove={mgmt.removeRecord} onResetAll={mgmt.resetAll} />}

        </CardContent>
      </Card>
    </div>
  );
}
