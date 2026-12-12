"use client";

import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { PageHeader } from '@/components/page-header';
import { useSessionStore } from '../../../auth/useSessionStore';
import { useAttendanceManagement } from '../hooks/useAttendanceManagement';
import { AttendanceExceptionsQueue } from '../components/AttendanceExceptionsQueue';

export function AttendanceExceptionsManagementScreen() {
  const profile = useSessionStore((state) => state.profile);
  if (profile?.role !== 'manager' || !profile.active) {
    return <p role="status">Only active Management accounts can open this Attendance page.</p>;
  }
  return <ManagementBody key={profile.key} />;
}

function ManagementBody() {
  const mgmt = useAttendanceManagement();

  return (
    <div>
      <Button asChild variant="ghost" size="sm" className="mb-2">
        <Link href="/dashboard/attendance/management">
          <ArrowLeft />
          Management
        </Link>
      </Button>
      <PageHeader title="Exception requests" description="Pre-authorized off-site errands, site visits, and field assignments awaiting a decision." />
      <Card>
        <CardContent>
          <AttendanceExceptionsQueue pending={mgmt.pendingExceptions} onDecide={mgmt.decideException} />
        </CardContent>
      </Card>
    </div>
  );
}
