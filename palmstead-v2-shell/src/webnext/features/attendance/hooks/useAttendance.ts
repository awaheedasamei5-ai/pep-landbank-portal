"use client";

import { useCallback, useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getDataSource } from '../../../data/source';
import { getSupabaseClient } from '../../../data/client';
import { forgottenCheckoutCandidate, saveForgottenCheckout } from '../lib/forgottenCheckout';
import { useSessionStore } from '../../../auth/useSessionStore';
import { computeLateness } from '../lib/attendanceGeo';
import { drainPendingAttendancePhotos, uploadAttendancePhotoOrQueue } from '../lib/attendancePhotoQueue';
import type { AttendanceRecord } from '../../../types/domain';

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

// Adapted from the approved OSS foundation (mimnets/OpenHRApp's real
// src/hooks/attendance/useAttendance.ts) -- two genuinely valuable real
// behaviors this app never had: (1) on load, reconcile any PAST date
// left checked-in with no checkout and auto-close it with a plain
// explanation, instead of leaving a broken-looking open session sitting
// there forever; (2) drain any sign-in photo that failed to upload on a
// previous visit (attendancePhotoQueue.ts) in the background, every
// time this screen opens. Lateness/off-site logic is V1's own real
// rule (attendanceGeo.ts), not this repo's.
export function useAttendance() {
  const profile = useSessionStore((s) => s.profile);
  const demoMode = useSessionStore((s) => s.demoMode);
  const queryClient = useQueryClient();
  const staffKey = profile?.key ?? '';
  const staffName = profile?.name ?? '';

  const [currentTime, setCurrentTime] = useState(new Date());
  const [status, setStatus] = useState<'idle' | 'loading' | 'success'>('idle');
  const [reconcileMessage, setReconcileMessage] = useState<string | null>(null);

  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const { data: policy } = useQuery({
    queryKey: ['attendancePolicy'],
    queryFn: () => getDataSource(demoMode).attendancePolicy.current(),
  });

  const { data: today, isLoading: isLoadingToday } = useQuery({
    queryKey: ['attendanceToday', staffKey],
    enabled: !!staffKey,
    queryFn: () => getDataSource(demoMode).attendance.today(staffKey),
  });

  const { data: history } = useQuery({
    queryKey: ['attendanceHistory', staffKey],
    enabled: !!staffKey,
    queryFn: () => getDataSource(demoMode).attendance.history(staffKey, 14),
  });

  // Keep the established auto-close behavior, but only report a confirmed
  // save on the same unchanged open shift.
  useEffect(() => {
    if (!history || !policy || !staffKey || demoMode) return;
    const client = getSupabaseClient();
    if (!client) return;
    const today = todayIso();
    let active = true;
    void (async () => {
      const dates: string[] = [];
      for (const rec of history) {
        if (!active) break;
        const candidate = forgottenCheckoutCandidate(rec, staffKey, today, policy.workEndTime);
        if (!candidate) continue;
        try {
          if (await saveForgottenCheckout(client, candidate)) dates.push(rec.workDate);
        } catch {
          // Leave unverified records open for the existing correction route.
        }
      }
      if (!active || !dates.length) return;
      setReconcileMessage(`We auto-closed your forgotten check-out from ${dates.join(', ')}. Please remember to check out at the end of your day.`);
      void queryClient.invalidateQueries({ queryKey: ['attendanceHistory', staffKey] });
      void queryClient.invalidateQueries({ queryKey: ['attendanceToday', staffKey] });
    })();
    return () => { active = false; };
  }, [history, policy, staffKey, demoMode, queryClient]);

  useEffect(() => {
    drainPendingAttendancePhotos();
  }, []);

  const signIn = useCallback(
    async (opts: { lat?: number; lng?: number; accuracy?: number; isOffSite: boolean; offSiteReason: string; lateReason: string; photoDataUri: string | null }) => {
      setStatus('loading');
      try {
        const now = new Date();
        const isLate = computeLateness(now, policy ?? null);
        let photoPath: string | null = null;
        if (opts.photoDataUri) {
          photoPath = await uploadAttendancePhotoOrQueue(staffKey, todayIso(), opts.photoDataUri);
        }
        const rec = await getDataSource(demoMode).attendance.signIn(staffKey, staffName, {
          lat: opts.lat,
          lng: opts.lng,
          accuracy: opts.accuracy,
          deviceInfo: navigator.userAgent,
          offSite: opts.isOffSite,
          reason: opts.isOffSite ? opts.offSiteReason : undefined,
          late: isLate,
          lateReason: isLate ? opts.lateReason : undefined,
          photo: photoPath ?? undefined,
        });
        setStatus('success');
        queryClient.invalidateQueries({ queryKey: ['attendanceToday', staffKey] });
        queryClient.invalidateQueries({ queryKey: ['attendanceHistory', staffKey] });
        return rec;
      } catch (e) {
        setStatus('idle');
        throw e;
      }
    },
    [staffKey, staffName, policy, demoMode, queryClient],
  );

  const signOut = useCallback(
    async (record: AttendanceRecord, opts: { lat?: number; lng?: number; accuracy?: number; isOffSite: boolean; offSiteReason: string }) => {
      setStatus('loading');
      try {
        const rec = await getDataSource(demoMode).attendance.signOut(staffKey, record.id, {
          lat: opts.lat,
          lng: opts.lng,
          accuracy: opts.accuracy,
          offSite: opts.isOffSite,
          reason: opts.isOffSite ? opts.offSiteReason : undefined,
        });
        setStatus('success');
        queryClient.invalidateQueries({ queryKey: ['attendanceToday', staffKey] });
        queryClient.invalidateQueries({ queryKey: ['attendanceHistory', staffKey] });
        return rec;
      } catch (e) {
        setStatus('idle');
        throw e;
      }
    },
    [staffKey, demoMode, queryClient],
  );

  return { currentTime, today, isLoadingToday, policy, status, setStatus, signIn, signOut, reconcileMessage, dismissReconcileMessage: () => setReconcileMessage(null) };
}
