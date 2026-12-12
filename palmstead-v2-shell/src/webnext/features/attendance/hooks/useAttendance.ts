"use client";

import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getDataSource } from '../../../data/source';
import { useSessionStore } from '../../../auth/useSessionStore';
import { computeLateness } from '../lib/attendanceGeo';
import { drainPendingAttendancePhotos, uploadAttendancePhotoOrQueue } from '../lib/attendancePhotoQueue';
import type { AttendanceRecord } from '../../../types/domain';

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

// Adapted from OpenHRApp's check-in flow. Keep photo retries, but do not
// fabricate end-of-day timestamps when HR records have no verified checkout.
export function useAttendance() {
  const profile = useSessionStore((s) => s.profile);
  const demoMode = useSessionStore((s) => s.demoMode);
  const queryClient = useQueryClient();
  const staffKey = profile?.key ?? '';
  const staffName = profile?.name ?? '';

  const [currentTime, setCurrentTime] = useState(new Date());
  const [status, setStatus] = useState<'idle' | 'loading' | 'success'>('idle');
  const [reconcileMessage, setReconcileMessage] = useState<string | null>(null);
  const lastReminder = useRef('');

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

  // Opening Attendance should never write a guessed checkout into the log.
  useEffect(() => {
    if (!history || !staffKey) return;
    const dates=[...new Set(history.filter(r=>r.workDate<todayIso()&&r.signInAt&&!r.signOutAt)
      .map(r=>r.workDate))].sort();
    const signature=dates.join(', ');
    if(signature===lastReminder.current)return;
    lastReminder.current=signature;
    setReconcileMessage(signature?`No check-out is on record for ${signature}. Request a correction if you need to add the actual time.`:null);
  }, [history, staffKey]);

  useEffect(() => {
    drainPendingAttendancePhotos();
  }, []);

  const signIn = useCallback(
    async (opts: { lat?: number; lng?: number; accuracy?: number; isOffSite: boolean; offSiteReason: string; lateReason?: string; photoDataUri: string | null }) => {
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
