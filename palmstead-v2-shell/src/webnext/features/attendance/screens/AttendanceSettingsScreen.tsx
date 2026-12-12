"use client";

import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/page-header';
import { useSessionStore } from '../../../auth/useSessionStore';
import { useAttendanceSettings } from '../hooks/useAttendanceSettings';
import { AttendancePolicyCard } from '../components/AttendancePolicyCard';
import { OfficeLocationsCard } from '../components/OfficeLocationsCard';

export function AttendanceSettingsScreen() {
  const p=useSessionStore(s=>s.profile);
  if(p?.role!=="manager"||!p.active)return <p role="status">Only active Management accounts can change Attendance settings.</p>;
  return <SettingsBody key={p.key}/>;
}
function SettingsBody() {
  const settings=useAttendanceSettings();
  return (
    <div>
      <Button asChild variant="ghost" size="sm" className="mb-2"><Link href="/dashboard/attendance/management"><ArrowLeft/>Management</Link></Button>
      <PageHeader title="Policy & locations" description="Set workdays, hours and the office locations Attendance checks against."/>
      <div className="grid min-w-0 gap-6 xl:grid-cols-2">
        <OfficeLocationsCard locations={settings.locations.data??[]} loading={settings.locations.isPending}
          unavailable={settings.locations.isError||settings.locations.isPaused} retry={async()=>{ const result=await settings.locations.refetch(); return result.isSuccess?result.data:null; }}
          onCreate={settings.create} onUpdate={settings.update}/>
        {settings.policy.isError||settings.policy.isPaused?<p role="alert" className="text-sm">Attendance policy could not load. <button type="button" className="underline" onClick={()=>void settings.policy.refetch()}>Retry</button></p>:
          settings.policy.isPending?<p role="status" className="text-sm">Loading Attendance policy…</p>:
          <AttendancePolicyCard policy={settings.policy.data??null} onUpdate={settings.updatePolicy}/>}
      </div>
    </div>
  );
}
