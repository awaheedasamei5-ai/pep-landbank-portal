"use client";

import { useEffect } from "react";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { requireSupabase } from "@/lib/supabase.client";

export type MeetingInviteStatus = "invited" | "accepted" | "declined";

export interface MeetingInvitee {
  id: string;
  staffKey: string;
  staffName: string | null;
  status: MeetingInviteStatus;
  respondedAt: string | null;
}

export interface ScheduleMeeting {
  id: string;
  ownerKey: string;
  ownerName: string | null;
  title: string;
  description: string | null;
  date: string;
  startTime: string | null;
  endTime: string | null;
  location: string | null;
  status: string;
  invitees: MeetingInvitee[];
}

export interface ActiveStaffOption {
  key: string;
  name: string;
  department: string | null;
}

export interface MeetingAvailability {
  staffKey: string;
  taskCount: number;
  meetingCount: number;
}

export interface SuggestedMeetingSlot {
  startTime: string;
  endTime: string;
  busyInviteeCount: number;
  inviteeCount: number;
}

export function useSuggestMeetingSlots() {
  return useMutation({
    mutationFn: async (input: {
      date: string;
      preferredStart: string;
      durationMinutes: number;
      organizerKey: string;
      inviteeKeys: string[];
      excludeId?: string;
    }): Promise<SuggestedMeetingSlot[]> => {
      const { data, error } = await requireSupabase().rpc("suggest_schedule_meeting_slots", {
        p_item_date: input.date,
        p_preferred_start: input.preferredStart,
        p_duration_minutes: input.durationMinutes,
        p_organizer_key: input.organizerKey,
        p_invitee_keys: [...new Set(input.inviteeKeys)],
        p_exclude_id: input.excludeId ?? null,
      });
      if (error) throw error;
      return (data ?? []).map(
        (row: { slot_start: string; slot_end: string; busy_invitee_count: number; invitee_count: number }) => ({
          startTime: row.slot_start.slice(0, 5),
          endTime: row.slot_end.slice(0, 5),
          busyInviteeCount: Number(row.busy_invitee_count),
          inviteeCount: Number(row.invitee_count),
        }),
      );
    },
  });
}

export async function checkMeetingAvailability(input: {
  date: string;
  startTime: string;
  endTime: string;
  staffKeys: string[];
  excludeId?: string;
}): Promise<MeetingAvailability[]> {
  const { data, error } = await requireSupabase().rpc("check_schedule_meeting_availability", {
    p_item_date: input.date,
    p_start_time: input.startTime,
    p_end_time: input.endTime,
    p_staff_keys: [...new Set(input.staffKeys)],
    p_exclude_id: input.excludeId ?? null,
  });
  if (error) throw error;
  return (data ?? []).map((row: { staff_key: string; task_count: number; meeting_count: number }) => ({
    staffKey: row.staff_key,
    taskCount: Number(row.task_count),
    meetingCount: Number(row.meeting_count),
  }));
}

export function useMeetingAvailability(input: {
  date: string;
  startTime: string;
  endTime: string;
  staffKeys: string[];
  excludeId?: string;
  enabled: boolean;
}) {
  return useQuery({
    queryKey: [
      "meetingAvailability",
      input.date,
      input.startTime,
      input.endTime,
      [...input.staffKeys].sort().join("|"),
      input.excludeId,
    ],
    queryFn: () => checkMeetingAvailability(input),
    enabled: input.enabled,
    staleTime: 0,
  });
}

interface MeetingRow {
  id: string;
  owner_key: string;
  owner_name: string | null;
  title: string;
  description: string | null;
  item_date: string;
  start_time: string | null;
  end_time: string | null;
  meeting_location: string | null;
  status: string;
}

interface InviteeRow {
  id: string;
  schedule_item_id: string;
  staff_key: string;
  staff_name: string | null;
  status: MeetingInviteStatus;
  responded_at: string | null;
}

const MEETING_COLUMNS =
  "id,owner_key,owner_name,title,description,item_date,start_time,end_time,meeting_location,status";

function mapInvitee(row: InviteeRow): MeetingInvitee {
  return {
    id: row.id,
    staffKey: row.staff_key,
    staffName: row.staff_name,
    status: row.status,
    respondedAt: row.responded_at,
  };
}

export type ScheduleMeetingSummary = Omit<ScheduleMeeting, "invitees">;

function mapMeetingSummary(row: MeetingRow): ScheduleMeetingSummary {
  return {
    id: row.id,
    ownerKey: row.owner_key,
    ownerName: row.owner_name,
    title: row.title,
    description: row.description,
    date: row.item_date,
    startTime: row.start_time?.slice(0, 5) ?? null,
    endTime: row.end_time?.slice(0, 5) ?? null,
    location: row.meeting_location,
    status: row.status,
  };
}

async function fetchMeetings(fromDate: string, toDate: string, signal: AbortSignal): Promise<ScheduleMeetingSummary[]> {
  const client = requireSupabase();
  const { data, error } = await client
    .from("schedule_items")
    .select(MEETING_COLUMNS)
    .eq("kind", "meeting")
    .gte("item_date", fromDate)
    .lte("item_date", toDate)
    .order("item_date")
    .order("start_time")
    .abortSignal(signal);
  if (error) throw error;
  signal.throwIfAborted();

  return ((data ?? []) as MeetingRow[]).map(mapMeetingSummary);
}

async function fetchMeetingDetails(id: string, signal: AbortSignal): Promise<ScheduleMeeting | null> {
  const client = requireSupabase();
  const { data, error } = await client
    .from("schedule_items")
    .select(MEETING_COLUMNS)
    .eq("kind", "meeting")
    .eq("id", id)
    .abortSignal(signal)
    .maybeSingle();
  if (error) throw error;
  signal.throwIfAborted();
  if (!data) return null;

  const { data: invitees, error: inviteeError } = await client
    .from("schedule_item_invitees")
    .select("id,schedule_item_id,staff_key,staff_name,status,responded_at")
    .eq("schedule_item_id", id)
    .abortSignal(signal);
  if (inviteeError) throw inviteeError;
  return {
    ...mapMeetingSummary(data as MeetingRow),
    invitees: ((invitees ?? []) as InviteeRow[]).map(mapInvitee),
  };
}

const MEETINGS_KEY = ["operationsMeetings"] as const;

export function useScheduleMeetings(agentKey: string | undefined, fromDate: string, toDate: string) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: [...MEETINGS_KEY, agentKey, fromDate, toDate],
    queryFn: ({ signal }) => fetchMeetings(fromDate, toDate, signal),
    enabled: Boolean(agentKey),
  });

  useEffect(() => {
    if (!agentKey) return;
    const client = requireSupabase();
    const invalidate = () => void queryClient.invalidateQueries({ queryKey: MEETINGS_KEY });
    const channel = client
      .channel(`operations-meetings:${agentKey}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "schedule_items" }, invalidate)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "schedule_item_invitees",
        },
        invalidate,
      )
      .subscribe();
    return () => {
      void client.removeChannel(channel);
    };
  }, [agentKey, queryClient]);

  return query;
}

// Use the same invalidation prefix for calendar rows and per-meeting details.
export function useScheduleMeetingDetails(agentKey: string | undefined, id: string | null) {
  return useQuery({
    queryKey: [...MEETINGS_KEY, "details", agentKey, id],
    queryFn: ({ signal }) => id ? fetchMeetingDetails(id, signal) : Promise.resolve(null),
    enabled: Boolean(agentKey && id),
  });
}

export function useActiveMeetingStaff(profileKey: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ["operationsMeetingStaff", profileKey],
    enabled: Boolean(profileKey) && enabled,
    queryFn: async ({ signal }): Promise<ActiveStaffOption[]> => {
      if (!profileKey || !enabled) throw new Error("The staff picker is not open.");
      const { data, error } = await requireSupabase()
        .from("profiles")
        .select("agent_key,name,department")
        .eq("active", true)
        .order("name").abortSignal(signal);
      if (error) throw error;
      return (data ?? []).flatMap((row: { agent_key: string | null; name: string; department: string | null }) =>
        row.agent_key
          ? [
              {
                key: row.agent_key,
                name: row.name,
                department: row.department,
              },
            ]
          : [],
      );
    },
  });
}

export interface NewMeetingInput {
  title: string;
  description: string;
  date: string;
  startTime: string;
  endTime: string;
  location: string;
  inviteeKeys: string[];
}

export function useCreateScheduleMeeting() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: NewMeetingInput) => {
      const client = requireSupabase();
      const { error } = await client.rpc("create_schedule_meeting", {
        p_title: input.title.trim(),
        p_description: input.description.trim() || null,
        p_item_date: input.date,
        p_start_time: input.startTime,
        p_end_time: input.endTime,
        p_location: input.location.trim() || null,
        p_invitee_keys: [...new Set(input.inviteeKeys)],
      });
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: MEETINGS_KEY }),
  });
}

export function useReplaceScheduleMeetingInvitees() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { id: string; inviteeKeys: string[] }) => {
      const { data, error } = await requireSupabase().rpc("replace_schedule_meeting_invitees", {
        p_schedule_item_id: input.id,
        p_invitee_keys: [...new Set(input.inviteeKeys)],
      });
      if (error) throw error;
      return data as { added: number; removed: number; invitee_count: number };
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: MEETINGS_KEY }),
  });
}

export function useUpdateScheduleMeeting() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      patch,
    }: {
      id: string;
      patch: Partial<
        Pick<ScheduleMeeting, "title" | "description" | "date" | "startTime" | "endTime" | "location" | "status">
      >;
    }) => {
      const values: Record<string, string | null> = {};
      if (patch.title !== undefined) values.title = patch.title.trim();
      if (patch.description !== undefined) values.description = patch.description?.trim() || null;
      if (patch.date !== undefined) values.item_date = patch.date;
      if (patch.startTime !== undefined) values.start_time = patch.startTime;
      if (patch.endTime !== undefined) values.end_time = patch.endTime;
      if (patch.location !== undefined) values.meeting_location = patch.location?.trim() || null;
      if (patch.status !== undefined) values.status = patch.status;
      const { error } = await requireSupabase().from("schedule_items").update(values).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: MEETINGS_KEY }),
  });
}

export function useRespondToScheduleMeeting() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ inviteeId, response }: { inviteeId: string; response: "accepted" | "declined" }) => {
      const { error } = await requireSupabase().rpc("respond_to_schedule_invite", {
        p_invitee_id: inviteeId,
        p_response: response,
      });
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: MEETINGS_KEY }),
  });
}
