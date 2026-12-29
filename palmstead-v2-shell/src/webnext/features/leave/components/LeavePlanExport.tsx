"use client";

import { useId, useState } from 'react';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAuthStore } from '@/stores/auth/auth-store';
import { getDataSource } from '../../../data/source';

async function loadPdfFont(path: string) {
  const response = await fetch(path, { credentials: 'same-origin', signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw new Error('Could not load the PDF fonts');
  const array = new Uint8Array(await response.arrayBuffer());
  const chunks: string[] = [];
  for (let i = 0; i < array.length; i += 0x4000) chunks.push(String.fromCharCode(...array.subarray(i, i + 0x4000)));
  return btoa(chunks.join(''));
}

export function LeavePlanExport({ year, team = false }: { year: number; team?: boolean }) {
  const profile = useAuthStore((state) => state.profile);
  const inputId = useId();
  const [selectedYear, setSelectedYear] = useState(year);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const reportYear = team ? selectedYear : year;

  async function download() {
    if (!profile?.key || (team && profile.role !== 'manager') || busy) return;
    setBusy(true);
    setError(false);
    try {
      const source = getDataSource(false);
      const scope = team ? { kind: 'team' as const } : { kind: 'personal' as const, key: profile.key, name: profile.name };
      const [freshRequests, freshClosures] = await Promise.all([
        source.leaveRequests.listForPlan(scope, AbortSignal.timeout(20000)),
        source.leaveHolidays.list(),
      ]);
      const [{ createLeavePlanPdf }, regular, bold] = await Promise.all([
        import('../reports/leavePlanPdf'),
        loadPdfFont('/fonts/DejaVuSans-Dossier.ttf'),
        loadPdfFont('/fonts/DejaVuSans-Receipt-Bold.ttf'),
      ]);
      const current = useAuthStore.getState().profile;
      if (current?.key !== profile.key || (team && current.role !== 'manager')) throw new Error('Sign-in changed');
      const doc = createLeavePlanPdf(freshRequests, freshClosures, reportYear, scope, { regular, bold });
      doc.save(`palmstead-${team ? 'team' : 'my'}-leave-plan-${reportYear}.pdf`);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  if (!profile?.key || (team && profile.role !== 'manager')) return null;
  return <div className="grid gap-1">
    <div className="flex flex-wrap items-center gap-2">
      {team && <>
        <label htmlFor={inputId} className="sr-only">Leave plan PDF year</label>
        <select id={inputId} className="h-9 rounded-md border bg-background px-2 text-sm" value={selectedYear} disabled={busy}
          onChange={(event) => setSelectedYear(Number(event.target.value))}>
          {[year - 1, year, year + 1].map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
      </>}
      <Button type="button" variant="outline" disabled={busy} onClick={() => void download()}>
        <Download aria-hidden="true" />
        {busy ? 'Preparing PDF…' : team ? 'Download team plan PDF' : 'Download my plan PDF'}
      </Button>
    </div>
    {error && <p role="alert" className="text-sm text-destructive">Could not verify or download the leave plan. Try again.</p>}
  </div>;
}
