"use client";

import { useCallback, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getDataSource } from '../../../data/source';
import { useSessionStore } from '../../../auth/useSessionStore';
import { getSupabaseClient } from '../../../data/client';
import { mapAttendanceRow, mapAttendanceNoteRow } from '../../../data/mappers';
import { recentAttendanceWindow, readRecentAttendance } from '../lib/readRecentAttendance';
import { detectAttendancePatterns } from '../lib/attendanceRosterLogic';
import type { AttendanceRecord, NewOfficeLocation } from '../../../types/domain';

// Management's real view of the whole company's Attendance -- Attendance
// plan Part 4 ("everything about how attendance is judged lives here").
// One orchestration hook for the four things Management actually opens
// this for: who's in today, whose pattern needs a note, whose exception
// request is waiting, and the policy/office-location settings that
// decide what "late" and "at the office" even mean.
export function useAttendanceManagement(teamWorkDate?: string, historyWorkDate = teamWorkDate) {
  const profile = useSessionStore((s) => s.profile);
  const demoMode = useSessionStore((s) => s.demoMode);
  const queryClient = useQueryClient();
  const managerKey = profile?.key ?? '';
  const managerName = profile?.name ?? '';

  const invalidate = useCallback(
    (keys: string[]) => keys.forEach((k) => queryClient.invalidateQueries({ queryKey: [k] })),
    [queryClient],
  );

  const teamToday = useQuery({
    queryKey: ['attendanceListToday', managerKey, teamWorkDate],
    enabled: !!teamWorkDate && profile?.role === 'manager' && profile.active,
    queryFn: () => {
      if (!teamWorkDate) throw new Error('Attendance date is missing.');
      return getDataSource(demoMode).attendance.listToday(teamWorkDate);
    },
    refetchInterval: 30_000,
  });

  const historyEnabled = !!historyWorkDate && profile?.role === 'manager' && profile.active === true;
  const recent = useQuery({
    queryKey: ['attendanceListRange', managerKey, profile?.role, demoMode, historyWorkDate],
    enabled: historyEnabled,
    retry: false,
    queryFn: async ({ signal }) => {
      if (!historyWorkDate) throw new Error('Attendance history date is missing.');
      if (demoMode) return getDataSource(true).attendance.listRange(30);
      const client = getSupabaseClient();
      if (!client) throw new Error('Attendance history is unavailable.');
      return (await readRecentAttendance(client, recentAttendanceWindow(historyWorkDate), 'records', signal)).map(mapAttendanceRow);
    },
  });
  const recentVerified = recent.isSuccess && !recent.isPaused;
  const recent30 = recentVerified ? recent.data : [];

  const policyRead = useQuery({
    queryKey: ['attendancePolicy'],
    queryFn: () => getDataSource(demoMode).attendancePolicy.current(),
  });

  const { data: officeLocations } = useQuery({
    queryKey: ['officeLocations'],
    queryFn: () => getDataSource(demoMode).officeLocations.list(),
  });

  const { data: exceptions } = useQuery({
    queryKey: ['attendanceExceptions'],
    queryFn: () => getDataSource(demoMode).attendanceExceptions.list(),
  });

  const notesRead = useQuery({
    queryKey: ['attendanceNotes', 'management-range', managerKey, profile?.role, demoMode, historyWorkDate],
    enabled: historyEnabled && !!teamWorkDate,
    retry: false,
    queryFn: async ({ signal }) => {
      if (!historyWorkDate) throw new Error('Attendance history date is missing.');
      if (demoMode) return getDataSource(true).attendanceNotes.list();
      const client = getSupabaseClient();
      if (!client) throw new Error('Attendance notes are unavailable.');
      return (await readRecentAttendance(client, recentAttendanceWindow(historyWorkDate), 'notes', signal)).map(mapAttendanceNoteRow);
    },
  });
  const policy = policyRead.data;
  const notes = notesRead.isSuccess && !notesRead.isPaused ? notesRead.data : [];
  const suggestionsReady = recentVerified && !recent.isFetching && notesRead.isSuccess &&
    !notesRead.isFetching && !notesRead.isPaused && policyRead.isSuccess &&
    !policyRead.isFetching && !policyRead.isPaused && !!policy;
  const suggestionsUnavailable = recent.isError || recent.isPaused || notesRead.isError ||
    notesRead.isPaused || policyRead.isError || policyRead.isPaused || (policyRead.isSuccess && !policy);

  const pendingExceptions = useMemo(() => (exceptions ?? []).filter((e) => e.status === 'pending'), [exceptions]);

  const suggestions = useMemo(
    () => suggestionsReady ? detectAttendancePatterns(recent30, notes, policy ?? null) : [],
    [suggestionsReady, recent30, notes, policy],
  );

  const decideException = useCallback(
    async (id: string, status: 'approved' | 'declined') => {
      await getDataSource(demoMode).attendanceExceptions.decide(id, status, managerKey, managerName);
      invalidate(['attendanceExceptions']);
    },
    [demoMode, managerKey, managerName, invalidate],
  );

  const issueNote = useCallback(
    async (staffKey: string, staffName: string, kind: 'praise' | 'warning', reason: string, workDate: string) => {
      await getDataSource(demoMode).attendanceNotes.issue(staffKey, staffName, kind, reason, workDate, managerKey, managerName);
      invalidate(['attendanceNotes']);
    },
    [demoMode, managerKey, managerName, invalidate],
  );

  const updatePolicy = useCallback(
    async (input: { workStartTime: string; workEndTime: string; graceMinutes: number; workDays: number[] }) => {
      await getDataSource(demoMode).attendancePolicy.update(managerKey, managerName, input);
      invalidate(['attendancePolicy', 'attendanceTimingPolicies']);
    },
    [demoMode, managerKey, managerName, invalidate],
  );

  const createOfficeLocation = useCallback(
    async (input: NewOfficeLocation) => {
      await getDataSource(demoMode).officeLocations.create(managerKey, managerName, input);
      invalidate(['officeLocations']);
    },
    [demoMode, managerKey, managerName, invalidate],
  );

  const updateOfficeLocation = useCallback(
    async (id: string, patch: Partial<NewOfficeLocation & { isActive: boolean }>) => {
      await getDataSource(demoMode).officeLocations.update(id, patch);
      invalidate(['officeLocations']);
    },
    [demoMode, invalidate],
  );

  const removeOfficeLocation = useCallback(
    async (id: string) => {
      await getDataSource(demoMode).officeLocations.remove(id);
      invalidate(['officeLocations']);
    },
    [demoMode, invalidate],
  );

  const correctRecord = useCallback(
    async (snapshot: AttendanceRecord, patch: { signInAt?: string | null; signOutAt?: string | null }) => {
      const saved = await getDataSource(demoMode).attendance.update(snapshot, patch);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['attendanceListToday'] }),
        queryClient.invalidateQueries({ queryKey: ['attendanceListRange'] }),
      ]);
      return saved !== null;
    },
    [demoMode, queryClient],
  );

  const removeRecord = useCallback(
    async (id: string) => {
      await getDataSource(demoMode).attendance.remove(id);
      invalidate(['attendanceListToday', 'attendanceListRange']);
    },
    [demoMode, invalidate],
  );

  const resetAll = useCallback(async () => {
    await getDataSource(demoMode).attendance.resetAll();
    invalidate(['attendanceListToday', 'attendanceListRange']);
  }, [demoMode, invalidate]);

  return {
    today: teamToday.isSuccess ? teamToday.data : [],
    isLoadingToday: teamToday.isPending && !teamToday.isPaused,
    todayUnavailable: teamToday.isError || teamToday.isPaused,
    retryToday: () => void teamToday.refetch(),
    recent30,
    recentVerified,
    isLoadingRecent: recent.isPending && !recent.isPaused,
    recentUnavailable: recent.isError || recent.isPaused,
    retryRecent: () => void recent.refetch(),
    suggestionsReady,
    suggestionsUnavailable,
    retrySuggestions: () => void Promise.all([recent.refetch(), notesRead.refetch(), policyRead.refetch()]),
    policy: policy ?? null,
    officeLocations: officeLocations ?? [],
    exceptions: exceptions ?? [],
    pendingExceptions,
    notes: notes ?? [],
    suggestions,
    decideException,
    issueNote,
    updatePolicy,
    createOfficeLocation,
    updateOfficeLocation,
    removeOfficeLocation,
    correctRecord,
    removeRecord,
    resetAll,
  };
}
