"use client";

import { readTaskReminderRef, TASK_REMINDER_FRAGMENT } from "@/app/(main)/dashboard/_components/operations-reminder-cue-model";

import { useEffect, useMemo, useRef, useState } from "react";

import Link from "next/link";

import type {
  DateClickInfo,
  DateSelectInfo,
  EventClickInfo,
  EventDropInfo,
  EventInput,
  EventResizeDoneInfo,
} from "@fullcalendar/react";
import { useCalendarController } from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/react/daygrid";
import interactionPlugin from "@fullcalendar/react/interaction";
import listPlugin from "@fullcalendar/react/list";
import timeGridPlugin from "@fullcalendar/react/timegrid";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  BellRing,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Plus,
  Trash2,
  X,
  XIcon,
} from "lucide-react";

import { EventCalendarViews } from "@/components/calendar/event-calendar-views";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { SubmitButton } from "@/components/submit-button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { requireSupabase } from "@/lib/supabase.client";
import { useAuthStore } from "@/stores/auth/auth-store";

import { ScheduleMeetingComposer, ScheduleMeetingDetails } from "./schedule-meetings-dialogs";
import { SchedulePushSettings } from "./schedule-push-settings";
import {
  addScheduleDays,
  calendarDateOnly,
  calendarTime,
  workspaceDateOnly,
  workspaceDeadline,
  workspaceMonthRange,
} from "./schedule-time.ts";
import { getScheduleUrgency } from "./schedule-urgency";
import { urgentTaskScope, type UrgentTask, type UrgentTaskSelection } from "./read-urgent-schedule";
import { isVisibleScheduleMeeting, isVisibleScheduleTodo } from "./schedule-visibility";
import { useScheduleLeave } from "./use-schedule-leave";
import { needsApprovedLeaveCoverage } from "./schedule-leave-coverage";
import {
  checkScheduleConflicts,
  type RecurFreq,
  type Todo,
  useCreateRecurringTodo,
  useCreateSharedTodo,
  useCreateTodo,
  useDeleteTodo,
  useEscalateTodo,
  useLinkedScheduleTask,
  useMySchedule,
  useUrgentScheduleTasks,
  useUrgentTaskDetails,
  useRescheduleTodo,
  useUpdateTodo,
  useUpdateTodoStatus,
} from "./use-my-schedule";
import {
  type ScheduleMeetingSummary,
  useActiveMeetingStaff,
  useScheduleMeetingDetails,
  useScheduleMeetings,
  useUpdateScheduleMeeting,
} from "./use-schedule-meetings";

// Real "My Schedule" (day/week/month personal planner with reminders),
// ported from V1's real schedule_items (kind='todo') logic -- see
// use-my-schedule.ts for the full real-logic mapping. Built on the
// shell's own real FullCalendar integration (event-calendar-views.tsx),
// same reference pattern as /dashboard/calendar's own Calendar.tsx --
// editable:true + eventDrop/eventResize for real drag-to-reschedule,
// not a hand-rolled grid.
const VIEWS = [
  { key: "timeGridDay", label: "Day" },
  { key: "timeGridWeek", label: "Week" },
  { key: "dayGridMonth", label: "Month" },
  { key: "listWeek", label: "Agenda" },
] as const;

const STATUS_COLOR: Record<string, string> = {
  open: "var(--primary)",
  done: "var(--color-emerald-500)",
  cancelled: "var(--muted-foreground)",
  rescheduled: "var(--muted-foreground)",
};

function canMoveScheduleTodo(todo: Todo, canManage: boolean, staffKey?: string, isManager = false) {
  return Boolean(canManage && staffKey && todo.status === "open" &&
    (isManager || todo.ownerKey === staffKey || todo.assignedTo === staffKey));
}

function toEventInput(todo: Todo, canMove: boolean, needsCoverage: boolean): EventInput {
  const start = todo.startTime ? `${todo.date}T${todo.startTime}:00` : todo.date;
  const end = todo.endTime ? `${todo.date}T${todo.endTime}:00` : undefined;
  return {
    id: todo.id,
    title: needsCoverage ? `Needs coverage · ${todo.title}` : todo.status === "done" ? `✓ ${todo.title}` : todo.title,
    start,
    end,
    allDay: !todo.startTime,
    editable: canMove,
    durationEditable: canMove && Boolean(todo.startTime && todo.endTime),
    color: STATUS_COLOR[todo.status],
    classNames: todo.status === "cancelled" || todo.status === "rescheduled" ? ["opacity-40", "line-through"] : [],
    extendedProps: { kind: "todo", todo },
  };
}

function toMeetingEvent(meeting: ScheduleMeetingSummary, canEdit: boolean): EventInput {
  return {
    id: `meeting:${meeting.id}`,
    title: `Meeting · ${meeting.title}`,
    start: meeting.startTime ? `${meeting.date}T${meeting.startTime}:00` : meeting.date,
    end: meeting.endTime ? `${meeting.date}T${meeting.endTime}:00` : undefined,
    allDay: !meeting.startTime,
    color: "var(--chart-2)",
    editable: canEdit && meeting.status !== "cancelled",
    classNames: meeting.status === "cancelled" ? ["opacity-50", "line-through"] : [],
    extendedProps: { kind: "meeting", meeting },
  };
}

type TaskReminderSetting = {
  defaultMinutes: number;
  overrideMinutes: number | null;
  effectiveMinutes: number;
};

const DEVICE_REMINDER_OPTIONS = [
  { value: "0", label: "When this task starts" },
  { value: "15", label: "15 minutes before" },
  { value: "60", label: "1 hour before" },
  { value: "1440", label: "1 day before" },
] as const;

function reminderLeadLabel(minutes: number) {
  return DEVICE_REMINDER_OPTIONS.find((option) => Number(option.value) === minutes)?.label ?? "When this task starts";
}

function readTaskReminderSetting(data: unknown): TaskReminderSetting {
  const value = data as Partial<TaskReminderSetting> | null;
  const isAllowed = (minutes: unknown) => DEVICE_REMINDER_OPTIONS.some((option) => Number(option.value) === minutes);
  if (!value || !isAllowed(value.defaultMinutes) ||
      !(value.overrideMinutes === null || isAllowed(value.overrideMinutes)) ||
      value.effectiveMinutes !== (value.overrideMinutes ?? value.defaultMinutes)) {
    throw new Error("The task alert setting could not be verified.");
  }
  return value as TaskReminderSetting;
}

function TaskReminderOverride({ todo }: { todo: Todo }) {
  const profile = useAuthStore((state) => state.profile);
  const queryClient = useQueryClient();
  const taskStart = todo.startTime ? workspaceDeadline(todo.date, todo.startTime) : null;
  const canChoose =
    profile?.active && profile.key === todo.assignedTo && todo.status === "open" && taskStart !== null && taskStart > Date.now();
  const [draft, setDraft] = useState("default");
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const queryKey = ["myOpTodoPushOverride", profile?.key, todo.id] as const;
  const setting = useQuery({
    queryKey,
    retry: false,
    enabled: Boolean(profile?.active && canChoose),
    queryFn: async () => {
      const { data, error } = await requireSupabase().rpc("get_my_op_todo_push_override", {
        p_todo_id: todo.id,
      });
      if (error) throw error;
      return readTaskReminderSetting(data);
    },
  });

  useEffect(() => {
    if (setting.data)
      setDraft(setting.data.overrideMinutes === null ? "default" : String(setting.data.overrideMinutes));
  }, [setting.data]);

  async function checkSavedSetting() {
    const result = await setting.refetch();
    if (!result.isSuccess) return;
    setDraft(result.data.overrideMinutes === null ? "default" : String(result.data.overrideMinutes));
    setSaveError(null);
    setSaved(false);
  }

  async function save() {
    if (savingRef.current || !setting.data || setting.isError || setting.isFetching || saveError || !canChoose) return;
    if (taskStart === null || taskStart <= Date.now()) {
      setSaveError("This task has already started. You can no longer change its alert.");
      return;
    }
    const minutes = draft === "default" ? null : Number(draft);
    savingRef.current = true;
    setSaving(true);
    setSaveError(null);
    setSaved(false);
    try {
      const { data, error } = await requireSupabase().rpc("set_my_op_todo_push_override", {
        p_todo_id: todo.id,
        p_minutes: minutes,
      });
      if (error) throw error;
      const confirmed = readTaskReminderSetting(data);
      if (confirmed.overrideMinutes !== minutes) throw new Error("Save returned an unexpected alert setting.");
      queryClient.setQueryData(queryKey, confirmed);
      setSaved(true);
    } catch {
      setSaveError("Could not confirm whether the alert was saved. Check the saved alert before trying again.");
    } finally {
      setSaving(false);
      savingRef.current = false;
    }
  }

  if (!canChoose) return null;

  return (
    <div className="grid min-w-0 gap-2 rounded-md border bg-muted/20 p-3">
      <div className="flex items-center gap-2 text-sm font-medium">
        <BellRing className="size-4" aria-hidden="true" /> Device alert for this task
      </div>
      <p className="text-xs text-muted-foreground">
        This changes only your device alert for this task. Company SMS and missed-task reminders stay the same.
        Alerts already sent cannot be recalled or repeated.
      </p>
      {setting.isPending ? <p className="text-xs text-muted-foreground">Loading reminder choice…</p> : null}
      {setting.isError || saveError ? (
        <div className="grid gap-2">
          <p role="alert" className="text-xs text-destructive">
            {saveError ?? "Could not load the saved alert for this task."}
          </p>
          <Button type="button" size="sm" variant="outline" className="w-fit"
            disabled={setting.isFetching} onClick={() => void checkSavedSetting()}>
            {setting.isFetching ? "Checking…" : "Check saved alert"}
          </Button>
        </div>
      ) : null}
      {setting.data && !setting.isError && !saveError ? (
        <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-end">
          <div className="grid min-w-0 flex-1 gap-1">
            <label htmlFor={`task-reminder-${todo.id}`} className="text-xs font-medium">
              Alert me
            </label>
            <Select
              value={draft}
              onValueChange={(value) => {
                setDraft(value);
                setSaved(false);
                setSaveError(null);
              }}
              disabled={saving || setting.isFetching}
            >
              <SelectTrigger id={`task-reminder-${todo.id}`} className="w-full min-w-0">
                <SelectValue placeholder="Choose an alert time" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="default">
                  Use my default ({reminderLeadLabel(setting.data.defaultMinutes).toLowerCase()})
                </SelectItem>
                {DEVICE_REMINDER_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void save()}
            disabled={
              saving || setting.isFetching ||
              draft === (setting.data.overrideMinutes === null ? "default" : String(setting.data.overrideMinutes))
            }
          >
            {saving ? "Saving…" : "Save alert"}
          </Button>
        </div>
      ) : null}
      {saved ? (
        <p role="status" className="text-xs text-muted-foreground">
          Task alert saved.
        </p>
      ) : null}
    </div>
  );
}

function TodoDetailDialog({ todo, onClose, canManage }: { todo: Todo; onClose: () => void; canManage: boolean }) {
  const profile = useAuthStore((s) => s.profile);
  const updateStatus = useUpdateTodoStatus();
  const updateTodo = useUpdateTodo();
  const deleteTodo = useDeleteTodo();
  const reassignTodo = useEscalateTodo(profile?.key, profile?.name);
  const canReassign = canManage && profile?.role === "manager" && todo.status === "open" && !todo.recursFreq;
  const staffQuery = useActiveMeetingStaff(profile?.key, canReassign);
  const [title, setTitle] = useState(todo.title);
  const [notes, setNotes] = useState(todo.notes ?? "");
  const [contact, setContact] = useState(todo.contact ?? "");
  const [date, setDate] = useState(todo.date);
  const [startTime, setStartTime] = useState(todo.startTime ?? "");
  const [endTime, setEndTime] = useState(todo.endTime ?? "");
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [assignee, setAssignee] = useState(todo.assignedTo);
  const [assignmentError, setAssignmentError] = useState<string | null>(null);
  const [isAssigning, setIsAssigning] = useState(false);

  async function saveAssignment() {
    const target = staffQuery.data?.find((person) => person.key === assignee);
    if (!target || assignee === todo.assignedTo) return;
    setAssignmentError(null);
    setIsAssigning(true);
    try {
      await reassignTodo.mutateAsync({
        id: todo.id,
        toKey: target.key,
        toName: target.name,
        note: "Assigned by management",
      });
      onClose();
    } catch (error) {
      setAssignmentError(error instanceof Error ? error.message : "Could not assign this task. Try again.");
    } finally {
      setIsAssigning(false);
    }
  }

  async function saveEdits() {
    setFormError(null);
    if (!title.trim()) return setFormError("Add a title before saving.");
    if (Boolean(startTime) !== Boolean(endTime))
      return setFormError("Enter both a start and end time, or leave both blank.");
    if (startTime && endTime && endTime <= startTime) return setFormError("The end time must be after the start time.");
    setIsSaving(true);
    try {
      if (startTime && endTime && todo.assignedTo) {
        const conflicts = await checkScheduleConflicts(todo.assignedTo, date, startTime, endTime, todo.id);
        if (conflicts.length) {
          setFormError(
            `This overlaps with “${conflicts[0].title}” (${conflicts[0].startTime ?? "all day"}${conflicts[0].endTime ? `–${conflicts[0].endTime}` : ""}).`,
          );
          return;
        }
      }
      await updateTodo.mutateAsync({
        todo,
        patch: {
          title: title.trim(),
          notes: notes.trim() || null,
          contact: contact.trim() || null,
          date,
          startTime: startTime || null,
          endTime: endTime || null,
        },
      });
      onClose();
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Could not save this task. Try again.");
    } finally {
      setIsSaving(false);
    }
  }
  const hasChanges =
    title !== todo.title ||
    notes !== (todo.notes ?? "") ||
    contact !== (todo.contact ?? "") ||
    date !== todo.date ||
    startTime !== (todo.startTime ?? "") ||
    endTime !== (todo.endTime ?? "");

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{canManage ? "Edit task" : "Task details"}</DialogTitle>
          <DialogDescription>Saved schedule in Ghana time. This task’s start and due times use the same task date.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <dl aria-label="Saved task dates" className="grid grid-cols-2 gap-2 rounded-lg border bg-muted/30 p-3 text-sm">
            <div><dt className="text-xs text-muted-foreground">Start date</dt>
              <dd>{todo.startTime ? `${todo.date} · ${todo.startTime}` : "Not scheduled"}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Due date</dt>
              <dd>{todo.date}{todo.endTime ? ` · ${todo.endTime}` : ""}</dd></div>
          </dl>
          <div className="grid gap-1.5 text-sm font-medium">
            <label htmlFor="todo-edit-title">Task title</label>
            <Input
              id="todo-edit-title"
              disabled={!canManage}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="What needs to get done?"
              maxLength={160}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="grid gap-1.5 text-sm font-medium">
              <label htmlFor="todo-edit-date">Task date</label>
              <Input
                id="todo-edit-date"
                type="date"
                value={date}
                disabled={!canManage}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>
            <div className="grid gap-1.5 text-sm font-medium">
              <label htmlFor="todo-edit-start">Start time (optional)</label>
              <Input
                id="todo-edit-start"
                disabled={!canManage}
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
              />
            </div>
            <div className="grid gap-1.5 text-sm font-medium">
              <label htmlFor="todo-edit-end">End time (optional)</label>
              <Input
                id="todo-edit-end"
                type="time"
                value={endTime}
                disabled={!canManage}
                onChange={(e) => setEndTime(e.target.value)}
              />
            </div>
          </div>
          <div className="grid gap-1.5 text-sm font-medium">
            <label htmlFor="todo-edit-contact">Related client or reference (optional)</label>
            <Input
              id="todo-edit-contact"
              disabled={!canManage}
              value={contact}
              onChange={(e) => setContact(e.target.value)}
              placeholder="Client name, project, or reference"
            />
          </div>
          <div className="grid gap-1.5 text-sm font-medium">
            <label htmlFor="todo-edit-notes">Notes (optional)</label>
            <Textarea
              id="todo-edit-notes"
              disabled={!canManage}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Add details, next steps, or context"
              rows={3}
            />
          </div>
          <TaskReminderOverride todo={todo} />
          {formError && (
            <p role="alert" className="text-sm text-destructive">
              {formError}
            </p>
          )}
          {todo.escalatedToName && (
            <p className="text-muted-foreground text-xs">
              Escalated to {todo.escalatedToName}
              {todo.escalationNote && `: "${todo.escalationNote}"`}
            </p>
          )}
          {canReassign && (
            <div className="grid gap-2 rounded-md border p-3">
              <p className="text-sm font-medium">Assign to a staff member</p>
              <p className="text-xs text-muted-foreground">Currently assigned to {todo.assignedToName}.</p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Select value={assignee} onValueChange={setAssignee}>
                  <SelectTrigger aria-label="Assign task to" className="min-w-0 flex-1">
                    <SelectValue placeholder="Choose staff" />
                  </SelectTrigger>
                  <SelectContent>
                    {(staffQuery.data ?? []).map((person) => (
                      <SelectItem key={person.key} value={person.key}>
                        {person.name}
                        {person.department ? ` · ${person.department}` : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={isAssigning || assignee === todo.assignedTo || staffQuery.isLoading}
                  onClick={saveAssignment}
                >
                  {isAssigning ? "Assigning…" : "Assign task"}
                </Button>
              </div>
              {staffQuery.error && (
                <p role="alert" className="text-xs text-destructive">
                  Could not load staff list. Refresh and try again.
                </p>
              )}
              {assignmentError && (
                <p role="alert" className="text-xs text-destructive">
                  {assignmentError}
                </p>
              )}
            </div>
          )}
          {todo.recursFreq && <Badge variant="outline">Repeats {todo.recursFreq}</Badge>}
        </div>
        <DialogFooter className="flex-wrap gap-2 sm:justify-between">
          <div className="flex flex-wrap gap-2">
            {canManage && hasChanges && (
              <Button size="sm" variant="outline" disabled={isSaving} onClick={saveEdits}>
                Save changes
              </Button>
            )}
            {canManage && todo.status === "open" && (
              <Button size="sm" onClick={() => updateStatus.mutateAsync({ todo, status: "done" }).then(onClose)}>
                <Check />
                Mark done
              </Button>
            )}
            {canManage && todo.status === "open" && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => updateStatus.mutateAsync({ todo, status: "cancelled" }).then(onClose)}
              >
                <X />
                Cancel
              </Button>
            )}
          </div>
          {canManage && (
            <ConfirmDialog
              trigger={
                <Button variant="ghost" size="icon-sm">
                  <Trash2 className="size-4" />
                </Button>
              }
              title="Delete this item?"
              description="This permanently removes it from your schedule."
              confirmLabel="Delete"
              onConfirm={() => deleteTodo.mutateAsync(todo).then(onClose)}
            />
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function QuickAddForm({ defaultDate, onDone }: { defaultDate: string; onDone: (assignedTo?: string) => void }) {
  const profile = useAuthStore((s) => s.profile);
  const createTodo = useCreateTodo(profile?.key, profile?.name);
  const createSharedTodo = useCreateSharedTodo();
  const createRecurring = useCreateRecurringTodo(profile?.key, profile?.name);
  const staffQuery = useActiveMeetingStaff(profile?.key);
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [contact, setContact] = useState("");
  const [date, setDate] = useState(defaultDate);
  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");
  const [repeat, setRepeat] = useState(false);
  const [freq, setFreq] = useState<RecurFreq>("weekly");
  const [until, setUntil] = useState("");
  const [assignees, setAssignees] = useState<string[] | null>(null);
  const selectedAssignees = assignees ?? (profile?.key ? [profile.key] : []);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submitInFlight = useRef(false);
  const [conflict, setConflict] = useState<{
    title: string;
    startTime: string | null;
    endTime: string | null;
    kind: "task" | "meeting";
  } | null>(null);
  const [checkingConflicts, setCheckingConflicts] = useState(false);
  const [conflictCheckError, setConflictCheckError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  // Preview only. Clear old results as the slot changes; the save checks
  // the exact submitted slot and assignees again before writing.
  useEffect(() => {
    setConflict(null);
    setConflictCheckError(null);
    setFormError(null);
    if (!profile?.key || !date || !startTime || !endTime || startTime >= endTime) {
      setCheckingConflicts(false);
      return;
    }
    let cancelled = false;
    setCheckingConflicts(true);
    setConflictCheckError(null);
    const timer = setTimeout(async () => {
      try {
        const checks = await Promise.all(
          (repeat ? [profile.key] : selectedAssignees).map((key) =>
            checkScheduleConflicts(key, date, startTime || "", endTime || ""),
          ),
        );
        if (!cancelled) setConflict(checks.flat()[0] ?? null);
      } catch {
        if (!cancelled) {
          setConflict(null);
          setConflictCheckError("We couldn't check your schedule. Try again before adding this task.");
        }
      } finally {
        if (!cancelled) setCheckingConflicts(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [profile?.key, assignees, repeat, date, startTime, endTime]);

  async function submit() {
    setFormError(null);
    if (!title.trim()) return setFormError("Add a title for this task.");
    if (!date) return setFormError("Choose a due date.");
    if (Boolean(startTime) !== Boolean(endTime))
      return setFormError("Enter both a start and end time, or leave both blank.");
    if (startTime && endTime && endTime <= startTime) return setFormError("The end time must be after the start time.");
    if (repeat && until && until < date)
      return setFormError("The repeat end date must be on or after the first task date.");
    if (!repeat && selectedAssignees.length === 0) return setFormError("Choose at least one colleague.");
    if (submitInFlight.current) return;
    if (!repeat && selectedAssignees.some((key) => !staffQuery.data?.some((person) => person.key === key)))
      return setFormError("Choose active colleagues for this task.");
    const input = {
      title: title.trim(),
      notes: notes.trim() || null,
      contact: contact.trim() || null,
      date,
      startTime: startTime || null,
      endTime: endTime || null,
    };
    submitInFlight.current = true;
    setIsSubmitting(true);
    try {
      if (startTime && endTime) {
        const keys = repeat && profile?.key ? [profile.key] : selectedAssignees;
        const busy = await Promise.all(keys.map((key) => checkScheduleConflicts(key, date, startTime, endTime)))
          .catch(() => { throw new Error("Could not check this time slot. Try adding the task again."); });
        const overlap = busy.flat()[0];
        if (overlap) {
          setFormError(`This time overlaps with “${overlap.title}”. Choose another time.`);
          return;
        }
      }
      if (repeat) await createRecurring.mutateAsync({ ...input, recur: { freq, interval: 1, until: until || null } });
      else if (selectedAssignees.length === 1 && selectedAssignees[0] === profile?.key)
        await createTodo.mutateAsync(input);
      else await createSharedTodo.mutateAsync({ ...input, assignees: selectedAssignees });
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Could not create this task. Try again.");
      return;
    } finally {
      submitInFlight.current = false;
      setIsSubmitting(false);
    }
    setTitle("");
    setNotes("");
    setContact("");
    setStartTime("");
    setEndTime("");
    setRepeat(false);
    setUntil("");
    setAssignees(null);
    onDone(profile?.key);
  }

  return (
    <Card className="mb-4">
      <CardContent className="grid gap-4 pt-6">
        <div>
          <h3 className="font-semibold">Plan a task</h3>
          <p className="text-sm text-muted-foreground">
            Add the work, choose when it is due, and include useful context.
          </p>
        </div>
        <div className="grid gap-1.5 text-sm font-medium">
          <label htmlFor="todo-new-title">Task title</label>
          <Input
            id="todo-new-title"
            placeholder="e.g. Call client about site visit"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={160}
          />
        </div>
        {!repeat && (
          <div className="grid gap-1.5 text-sm font-medium">
            <span>Assign to</span>
            {staffQuery.isLoading && <p role="status" className="text-xs text-muted-foreground">Loading staff…</p>}
            <div className="grid max-h-40 gap-1 overflow-y-auto rounded-lg border p-2 sm:grid-cols-2" role="group" aria-label="Task assignees">
              {(staffQuery.data ?? []).map((person) => (
                <label key={person.key} className="flex min-w-0 items-center gap-2 rounded-md p-1.5 hover:bg-muted">
                  <input
                    type="checkbox"
                    checked={selectedAssignees.includes(person.key)}
                    onChange={() => {
                      const next = selectedAssignees.includes(person.key)
                        ? selectedAssignees.filter((key) => key !== person.key)
                        : [...selectedAssignees, person.key];
                      setAssignees(next);
                    }}
                  />
                  <span className="min-w-0 truncate">{person.name}{person.department ? ` · ${person.department}` : ""}</span>
                </label>
              ))}
            </div>
            {staffQuery.error && (
              <p role="alert" className="text-xs text-destructive">
                Could not load staff. Refresh before assigning this task.
              </p>
            )}
            <p className="text-xs text-muted-foreground">Choose one or more colleagues. Each can complete their own assignment and receive reminders.</p>
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="grid gap-1.5 text-sm font-medium">
            <label htmlFor="todo-new-date">Task date</label>
            <Input id="todo-new-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div className="grid gap-1.5 text-sm font-medium">
            <label htmlFor="todo-new-start">Start time (optional)</label>
            <Input id="todo-new-start" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
          </div>
          <div className="grid gap-1.5 text-sm font-medium">
            <label htmlFor="todo-new-end">End time (optional)</label>
            <Input id="todo-new-end" type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
          </div>
        </div>
        {date && <dl aria-label="Task dates before saving" className="grid grid-cols-2 gap-2 rounded-lg border bg-muted/30 p-3 text-sm">
          <div><dt className="text-xs text-muted-foreground">Start date</dt>
            <dd>{startTime ? `${date} · ${startTime}` : "Not scheduled"}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Due date</dt>
            <dd>{date}{endTime ? ` · ${endTime}` : ""}</dd></div>
        </dl>}
        <Alert>
          <BellRing />
          <AlertTitle>Automatic task reminders</AlertTitle>
          <AlertDescription>
            Timed tasks send an SMS to the assigned staff member at the scheduled start. If it remains open, one
            missed-task SMS follows after the end time and grace period. All-day tasks have no timed SMS reminders.
            Messages use the staff member’s phone number on their profile.
          </AlertDescription>
        </Alert>
        <div className="grid gap-1.5 text-sm font-medium">
          <label htmlFor="todo-new-contact">Related client or reference (optional)</label>
          <Input
            id="todo-new-contact"
            value={contact}
            onChange={(e) => setContact(e.target.value)}
            placeholder="Client name, project, or reference"
          />
        </div>
        <div className="grid gap-1.5 text-sm font-medium">
          <label htmlFor="todo-new-notes">Notes (optional)</label>
          <Textarea
            id="todo-new-notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Add instructions or context for this task"
            rows={3}
          />
        </div>
        {conflict && (
          <p className="flex items-center gap-1.5 text-amber-600 text-xs dark:text-amber-400">
            <AlertTriangle className="size-3.5" />
            This time overlaps with an assigned {conflict.kind}: &quot;
            {conflict.title}&quot; ({conflict.startTime ?? "all day"}
            {conflict.endTime ? `–${conflict.endTime}` : ""}).
          </p>
        )}
        {conflictCheckError && (
          <p role="alert" className="text-destructive text-xs">
            {conflictCheckError}
          </p>
        )}
        <div className="flex items-center gap-2 text-sm">
          <Switch id="repeat-todo" checked={repeat} onCheckedChange={setRepeat} />
          <label htmlFor="repeat-todo">Repeat</label>
        </div>
        {repeat && (
          <div className="flex flex-wrap items-center gap-2">
            <Select value={freq} onValueChange={(v) => setFreq(v as RecurFreq)}>
              <SelectTrigger className="w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="daily">Daily</SelectItem>
                <SelectItem value="weekly">Weekly</SelectItem>
                <SelectItem value="monthly">Monthly</SelectItem>
              </SelectContent>
            </Select>
            <Input
              type="date"
              value={until}
              onChange={(e) => setUntil(e.target.value)}
              className="w-40"
              placeholder="Until (optional)"
            />
          </div>
        )}
        {repeat && (
          <p className="text-xs text-muted-foreground">
            This creates up to 12 task dates in the series. You can adjust each task afterward.
          </p>
        )}
        {formError && (
          <p role="alert" className="text-sm text-destructive">
            {formError}
          </p>
        )}
        <SubmitButton
          type="button"
          disabled={checkingConflicts}
          loading={isSubmitting || createTodo.isPending || createSharedTodo.isPending || createRecurring.isPending}
          onClick={submit}
          className="ml-auto"
        >
          Add
        </SubmitButton>
      </CardContent>
    </Card>
  );
}

export function MyScheduleScreen() {
  const profile = useAuthStore((s) => s.profile);
  const [deviceReminderRef, setDeviceReminderRef] = useState<string | null>(null);
  const [legacyTodo, setLegacyTodo] = useState<{ id: string; date: string } | null>(null);
  const openedLinkedTodo = useRef<string | null>(null);
  const [reminderDialog, setReminderDialog] = useState<{ id: string; staff: string } | null>(null);
  useEffect(() => {
    if (window.location.hash.startsWith(TASK_REMINDER_FRAGMENT)) {
      setDeviceReminderRef(readTaskReminderRef(window.location.hash.slice(TASK_REMINDER_FRAGMENT.length)));
    }
    const params = new URLSearchParams(window.location.search);
    const id = params.get("todo");
    const date = params.get("date");
    if (id && date && /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(`${date}T12:00:00Z`))) {
      setLegacyTodo({ id, date });
    }
  }, []);
  const todoAccess = useQuery({
    queryKey: ["operationsTodoAccess", profile?.key],
    enabled: Boolean(profile?.key),
    refetchInterval: 15_000,
    queryFn: async () => {
      const client = requireSupabase();
      const [view, manage] = await Promise.all([
        client.rpc("has_permission", { p_key: "operations.todos.view" }),
        client.rpc("has_permission", { p_key: "operations.todos.manage" }),
      ]);
      if (view.error || manage.error) throw new Error("Operations to-do access could not be checked.");
      return { view: view.data === true, manage: manage.data === true };
    },
  });
  const canViewTodos = !todoAccess.isError && todoAccess.data?.view === true;
  const canManageTodos = canViewTodos && todoAccess.data?.manage === true;
  const meetingAccess = useQuery({
    queryKey: ["operationsMeetingAccess", profile?.key],
    enabled: Boolean(profile?.key),
    refetchInterval: 15_000,
    queryFn: async () => {
      const client = requireSupabase();
      const [view, manage] = await Promise.all([
        client.rpc("has_permission", { p_key: "operations.meetings.view" }),
        client.rpc("has_permission", { p_key: "operations.meetings.manage" }),
      ]);
      if (view.error || manage.error) throw new Error("Operations meeting access could not be checked.");
      return { view: view.data === true, manage: manage.data === true };
    },
  });
  const canViewMeetings = !meetingAccess.isError && meetingAccess.data?.view === true;
  const canManageMeetings = canViewMeetings && meetingAccess.data?.manage === true;
  const controller = useCalendarController();
  const explicitlyPickedView = useRef(false);
  const [jumpDate, setJumpDate] = useState("");
  const [jumpError, setJumpError] = useState("");
  useEffect(() => {
    const mobile = window.matchMedia("(max-width: 639px)");
    const setResponsiveView = () => {
      if (!explicitlyPickedView.current) controller.changeView(mobile.matches ? "listWeek" : "timeGridWeek");
    };
    setResponsiveView();
    mobile.addEventListener("change", setResponsiveView);
    return () => mobile.removeEventListener("change", setResponsiveView);
  }, [controller]);
  const taskMoveInFlight = useRef(false);
  const [taskMoveError, setTaskMoveError] = useState("");
  const reschedule = useRescheduleTodo(profile?.key, profile?.name);
  const updateMeeting = useUpdateScheduleMeeting();
  const staffQuery = useActiveMeetingStaff(profile?.key, profile?.role === "manager");
  const [showForm, setShowForm] = useState(false);
  const [showMeetingForm, setShowMeetingForm] = useState(false);
  const [selected, setSelected] = useState<Todo | null>(null);
  const [selectedUrgent, setSelectedUrgent] = useState<UrgentTaskSelection | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [selectedMeeting, setSelectedMeeting] = useState<{ id: string; viewer: string } | null>(null);
  const [teamScheduleKey, setTeamScheduleKey] = useState("");
  const [meetingDefaultDate, setMeetingDefaultDate] = useState(workspaceDateOnly(new Date()));
  const [meetingDefaultStart, setMeetingDefaultStart] = useState<string | undefined>();
  const [range, setRange] = useState(() => workspaceMonthRange(new Date()));
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const scheduleStaffKey = profile?.role === "manager" && teamScheduleKey ? teamScheduleKey : profile?.key;
  const leaveQuery = useScheduleLeave(
    canViewTodos && profile?.active ? profile.key : undefined,
    scheduleStaffKey,
    range.from,
    range.to,
  );
  const leaveDates = leaveQuery.isSuccess ? leaveQuery.data : undefined;
  const verifiedCoverageDates = useMemo(() => leaveDates && !leaveQuery.isPaused ? new Set(leaveDates) : undefined, [leaveDates, leaveQuery.isPaused]);
  const canReviewCoverage = Boolean(profile?.active && profile.role === "manager" && canManageTodos && !todoAccess.isPaused);

  // Keep the action queue anchored to today even when the calendar is
  // browsed to another month. This query is bounded to recent overdue work
  // and near-term tasks, independent of the visible calendar range.
  const {
    data: todos,
    isLoading: todosLoading,
    isError: todosError,
  } = useMySchedule(
    scheduleStaffKey,
    range.from,
    range.to,
  );
  const today = workspaceDateOnly(now);
  const urgentScope = urgentTaskScope(profile?.key, profile?.role, scheduleStaffKey, Boolean(profile?.active && canViewTodos && !todoAccess.isPaused));
  const triageTodos = useUrgentScheduleTasks(
    urgentScope ? profile?.key : undefined,
    profile?.role,
    scheduleStaffKey,
    addScheduleDays(today, -90),
    addScheduleDays(today, 3),
  );
  const urgentSelection = urgentScope && selectedUrgent?.scope === urgentScope ? selectedUrgent : null;
  const urgentDetails = useUrgentTaskDetails(urgentScope, scheduleStaffKey, urgentSelection);
  const urgentResult = urgentDetails.isSuccess && !urgentDetails.isFetching && !urgentDetails.isPaused ? urgentDetails.data : null;
  useEffect(() => {
    if (selectedUrgent && selectedUrgent.scope !== urgentScope) setSelectedUrgent(null);
  }, [selectedUrgent, urgentScope]);
  function openUrgentTask(task: UrgentTask) {
    if (!urgentScope) return;
    setSelected(null);
    setReminderDialog(null);
    setSelectedUrgent({ scope: urgentScope, task });
  }
  const reminderTarget = useQuery({
    queryKey: ["operationsDeviceReminderTarget", profile?.key, deviceReminderRef],
    enabled: Boolean(profile?.active && canViewTodos && deviceReminderRef),
    retry: false,
    queryFn: async ({ signal }): Promise<{ id: string; date: string } | null> => {
      if (!deviceReminderRef) return null;
      const { data, error } = await requireSupabase()
        .rpc("resolve_device_task_reminder", { p_event_id: deviceReminderRef }).abortSignal(signal);
      if (error) throw error;
      if (data === null) return null;
      const id = readTaskReminderRef(data?.id);
      if (!id || typeof data?.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(data.date)) {
        throw new Error("The task reminder response could not be verified.");
      }
      return { id, date: data.date };
    },
  });
  const deviceTarget = reminderTarget.isSuccess && !reminderTarget.isFetching ? reminderTarget.data : null;
  const linkedTodo = deviceReminderRef ? deviceTarget : legacyTodo;
  const linkedTodoQuery = useLinkedScheduleTask(canViewTodos ? profile?.key : undefined, linkedTodo);
  const linkedResult = linkedTodoQuery.isSuccess && !linkedTodoQuery.isFetching ? linkedTodoQuery.data : null;
  const verifiedReminder = linkedResult && reminderDialog?.id === linkedResult.id &&
    reminderDialog.staff === profile?.key && canViewTodos ? linkedResult : null;
  const activeTask = urgentSelection ? (urgentResult?.state === "ready" ? urgentResult.todo : null) : selected ?? verifiedReminder;
  useEffect(() => {
    if (!linkedTodo || !canViewTodos || !profile?.key || linkedResult?.id !== linkedTodo.id ||
        openedLinkedTodo.current === linkedTodo.id) return;
    openedLinkedTodo.current = linkedTodo.id;
    setReminderDialog({ id: linkedResult.id, staff: profile.key });
  }, [linkedTodo, linkedResult, canViewTodos, profile?.key]);

  async function openMovedReminderTask() {
    const staff = profile?.key;
    if (!staff || !canViewTodos) return;
    const result = await linkedTodoQuery.refetch();
    if (!result.isSuccess || !result.data || result.data.assignedTo !== staff ||
        useAuthStore.getState().profile?.key !== staff) return;
    setSelected(null);
    setSelectedUrgent(null);
    setReminderDialog({ id: result.data.id, staff });
  }
  const meetingsQuery = useScheduleMeetings(canViewMeetings ? profile?.key : undefined, range.from, range.to);
  const meetings = meetingsQuery.data;

  const events = useMemo(
    () => [
      ...(canViewTodos ? (todos ?? []) : []).filter((todo) => isVisibleScheduleTodo(todo.status)).map((todo) =>
        toEventInput(todo, canMoveScheduleTodo(todo, canManageTodos, profile?.key, profile?.role === "manager"),
          needsApprovedLeaveCoverage(todo, scheduleStaffKey, verifiedCoverageDates, canReviewCoverage))),
      ...(leaveDates ?? []).map((date): EventInput => ({
        id: `approved-leave:${date}`, title: "Approved leave", start: date, allDay: true,
        color: "var(--muted-foreground)", editable: false, durationEditable: false,
        extendedProps: { kind: "leave" },
      })),
      ...(canViewMeetings ? (meetings ?? []) : [])
        .filter((meeting) => isVisibleScheduleMeeting(meeting.status))
        .map((meeting) => toMeetingEvent(meeting, canManageMeetings && (profile?.role === "manager" || meeting.ownerKey === profile?.key))),
    ],
    [canViewTodos, canManageTodos, canViewMeetings, canManageMeetings, canReviewCoverage, leaveDates, verifiedCoverageDates, scheduleStaffKey, meetings, profile?.key, profile?.role, todos],
  );
  const meetingViewer = canViewMeetings ? profile?.key : undefined;
  const selectedMeetingId = meetingViewer && selectedMeeting?.viewer === meetingViewer ? selectedMeeting.id : null;
  const meetingDetails = useScheduleMeetingDetails(meetingViewer, selectedMeetingId);
  const verifiedMeeting = meetingDetails.isSuccess && meetingDetails.data?.id === selectedMeetingId
    ? meetingDetails.data
    : null;

  const urgency = useMemo(
    () =>
      getScheduleUrgency(
        urgentScope && triageTodos.isSuccess && !triageTodos.isPaused ? (triageTodos.data ?? []) : [],
        now,
        new Date(`${addScheduleDays(workspaceDateOnly(now), 3)}T23:59:59.999Z`),
      ),
    [urgentScope, triageTodos.isSuccess, triageTodos.isPaused, triageTodos.data, now],
  );
  const overdue = urgency.overdue;
  const dueToday = urgency.dueToday;
  const dueSoon = urgency.dueSoon;

  async function moveCalendarTask(todo: Todo, info: EventDropInfo | EventResizeDoneInfo) {
    const reject = (message: string) => {
      info.revert();
      setTaskMoveError(message);
    };
    if (!canMoveScheduleTodo(todo, canManageTodos, profile?.key, profile?.role === "manager"))
      return reject("You cannot move this task.");
    if (taskMoveInFlight.current) return reject("Wait for the previous task change to finish.");
    const { start, end, allDay } = info.event;
    if (!start) return reject("Choose a valid date for this task.");
    const newDate = calendarDateOnly(start);
    if (allDay !== !todo.startTime || Boolean(todo.startTime) !== Boolean(todo.endTime))
      return reject("Open the task to add or remove its start and end times.");
    const newStart = allDay ? null : calendarTime(start);
    const newEnd = allDay || !end ? null : calendarTime(end);
    if (allDay ? end && calendarDateOnly(end) !== addScheduleDays(newDate, 1) :
      !end || calendarDateOnly(end) !== newDate || !newStart || !newEnd || newEnd <= newStart)
      return reject("A task must start and finish on the same day. Choose a slot that ends after it starts.");
    if (newDate === todo.date && newStart === todo.startTime && newEnd === todo.endTime) {
      info.revert();
      return;
    }

    setTaskMoveError("");
    taskMoveInFlight.current = true;
    try {
      if (newStart !== null && newEnd !== null) {
        if (!todo.assignedTo) return reject("This task has no assignee. Open it to review the assignment.");
        const conflicts = await checkScheduleConflicts(todo.assignedTo, newDate, newStart, newEnd, todo.id)
          .catch(() => null);
        if (!conflicts) return reject("Could not check that time slot. The task was not moved.");
        if (conflicts.length) return reject(`This time overlaps with “${conflicts[0].title}”. Choose another time.`);
      }
      await reschedule.mutateAsync({ todo, newDate, newStart, newEnd });
      setTaskMoveError("");
    } catch {
      reject("Could not confirm the new time. Refresh My Schedule before trying again.");
    } finally {
      taskMoveInFlight.current = false;
    }
  }

  async function handleEventDrop(info: EventDropInfo) {
    const props = info.event.extendedProps as {
      kind?: string;
      todo?: Todo;
      meeting?: ScheduleMeetingSummary;
    };
    const newStart = info.event.start;
    if (!newStart) { info.revert(); return; }
    const newDate = calendarDateOnly(newStart);
    if (props.kind === "meeting" && props.meeting) {
      if (!canManageMeetings) { info.revert(); return; }
      try {
        await updateMeeting.mutateAsync({
          id: props.meeting.id,
          patch: {
            date: newDate,
            startTime: calendarTime(newStart),
            endTime: info.event.end ? calendarTime(info.event.end) : props.meeting.endTime,
          },
        });
      } catch {
        info.revert();
      }
      return;
    }
    if (props.todo) await moveCalendarTask(props.todo, info);
    else info.revert();
  }

  async function handleEventResize(info: EventResizeDoneInfo) {
    const props = info.event.extendedProps as {
      kind?: string;
      todo?: Todo;
      meeting?: ScheduleMeetingSummary;
    };
    if (props.todo) return moveCalendarTask(props.todo, info);
    const newStart = info.event.start;
    const newEnd = info.event.end;
    if (!newStart || !newEnd) { info.revert(); return; }
    try {
      if (props.kind === "meeting" && props.meeting) {
        if (!canManageMeetings) { info.revert(); return; }
        await updateMeeting.mutateAsync({
          id: props.meeting.id,
          patch: {
            date: calendarDateOnly(newStart),
            startTime: calendarTime(newStart),
            endTime: calendarTime(newEnd),
          },
        });
      } else info.revert();
    } catch {
      info.revert();
    }
  }

  function handleEventClick(info: EventClickInfo) {
    const props = info.event.extendedProps as {
      kind?: string;
      todo?: Todo;
      meeting?: ScheduleMeetingSummary;
    };
    if (props.kind === "meeting" && props.meeting && meetingViewer)
      setSelectedMeeting({ id: props.meeting.id, viewer: meetingViewer });
    else if (props.todo) { setSelectedUrgent(null); setSelected(props.todo); }
  }

  const [quickAddDate, setQuickAddDate] = useState(today);

  function handleDateClick(info: DateClickInfo) {
    if (!canManageTodos) return;
    setQuickAddDate(calendarDateOnly(info.date));
    setShowForm(true);
  }

  function handleSelect(info: DateSelectInfo) {
    if (!canManageTodos) return;
    setQuickAddDate(calendarDateOnly(info.start));
    setShowForm(true);
  }

  return (
    <div className="grid gap-4">
      {deviceReminderRef && canViewTodos && reminderTarget.isError && (
        <Alert><AlertTitle>Could not open the reminder</AlertTitle>
          <AlertDescription>Check your connection and try again.
            <Button type="button" variant="outline" size="sm" onClick={() => void reminderTarget.refetch()}>Retry reminder</Button>
          </AlertDescription>
        </Alert>
      )}
      {deviceReminderRef && canViewTodos && reminderTarget.isSuccess && !reminderTarget.isFetching && deviceTarget === null && (
        <Alert><AlertTitle>Task unavailable</AlertTitle><AlertDescription>Your own schedule remains available below.</AlertDescription></Alert>
      )}
      {linkedTodo && canViewTodos && linkedTodoQuery.isSuccess && !linkedTodoQuery.isFetching && linkedTodoQuery.data === null && (
        <Alert><AlertTitle>Task unavailable</AlertTitle><AlertDescription>This task may have moved, been removed, or is not assigned to you. Your own schedule remains available below.</AlertDescription></Alert>
      )}
      {linkedTodo && canViewTodos && linkedResult && linkedResult.id !== linkedTodo.id && (
        <Alert>
          <AlertTitle>Task rescheduled</AlertTitle>
          <AlertDescription>
            <p>This reminder is for the old slot. The current task is on {linkedResult.date} (Ghana time).</p>
            <Button type="button" variant="outline" size="sm" onClick={() => void openMovedReminderTask()}>
              Open rescheduled task
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {linkedTodo && canViewTodos && linkedTodoQuery.isError && (
        <Alert variant="destructive">
          <AlertTitle>Could not load the task from this reminder</AlertTitle>
          <AlertDescription>
            <Button type="button" variant="outline" size="sm" disabled={linkedTodoQuery.isFetching} onClick={() => void linkedTodoQuery.refetch()}>
              {linkedTodoQuery.isFetching ? "Checking…" : "Retry opening task"}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      <SchedulePushSettings />
      {todoAccess.isError && (
        <Alert variant="destructive">
          <AlertTitle>To-do access could not be checked</AlertTitle>
          <AlertDescription>Refresh this page before working on tasks.</AlertDescription>
        </Alert>
      )}
      {todoAccess.data && !canViewTodos && (
        <Alert>
          <AlertTitle>To-do access restricted</AlertTitle>
          <AlertDescription>
            Management controls access to Operations to-dos. Meetings have separate access settings.
          </AlertDescription>
        </Alert>
      )}
      {todoAccess.data && canViewTodos && !canManageTodos && (
        <Alert>
          <AlertTitle>To-dos are read-only</AlertTitle>
          <AlertDescription>
            You can review assigned tasks, but Management has restricted task changes.
          </AlertDescription>
        </Alert>
      )}
      {meetingAccess.isError && (
        <Alert variant="destructive"><AlertTitle>Meeting access could not be checked</AlertTitle><AlertDescription>Refresh this page before working on meetings.</AlertDescription></Alert>
      )}
      {meetingAccess.data && !canViewMeetings && (
        <Alert><AlertTitle>Meeting access restricted</AlertTitle><AlertDescription>Your to-dos remain available according to their own access settings.</AlertDescription></Alert>
      )}
      {meetingAccess.data && canViewMeetings && !canManageMeetings && (
        <Alert><AlertTitle>Meetings are read-only</AlertTitle><AlertDescription>You can review and respond to invitations, but cannot schedule or edit meetings.</AlertDescription></Alert>
      )}
      {urgentScope && triageTodos.isLoading && (
        <p role="status" className="text-sm text-muted-foreground">Checking overdue and upcoming tasks…</p>
      )}
      {urgentScope && (triageTodos.isError || triageTodos.isPaused) && (
        <Alert variant="destructive">
          <AlertTriangle />
          <AlertTitle>Could not check overdue and upcoming tasks</AlertTitle>
          <AlertDescription>
            <Button type="button" variant="outline" size="sm" disabled={triageTodos.isFetching} onClick={() => void triageTodos.refetch()}>
              {triageTodos.isFetching ? "Checking…" : "Retry task check"}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {!triageTodos.isError && overdue.length > 0 && (
        <Alert variant="destructive" className="border-destructive/40 bg-destructive/5">
          <AlertTriangle />
          <AlertTitle>
            {overdue.length} overdue task{overdue.length === 1 ? "" : "s"}
          </AlertTitle>
          <AlertDescription className="flex flex-wrap gap-2">
            {overdue.slice(0, 5).map((todo) => (
              <Button
                key={todo.id}
                variant="outline"
                size="sm"
                className="max-w-full"
                onClick={() => openUrgentTask(todo)}
                aria-label={`Open ${todo.title}, due ${todo.date}`}
              >
                <span className="min-w-0 flex-1 truncate">{todo.title}</span>
                <span className="shrink-0 text-muted-foreground">
                  {todo.date}
                  {todo.endTime || todo.startTime ? ` · ${todo.endTime || todo.startTime}` : ""}
                </span>
              </Button>
            ))}
            {overdue.length > 5 && <span>+{overdue.length - 5} more from the last 90 days</span>}
          </AlertDescription>
        </Alert>
      )}
      {!triageTodos.isError && ([
        { title: "Due today", tasks: dueToday },
        { title: "Upcoming · next 3 days", tasks: dueSoon },
      ] as const).filter(({ tasks }) => tasks.length > 0).map(({ title, tasks }) => (
        <Alert key={title} aria-label={title}>
          <CalendarDays />
          <AlertTitle>{title}</AlertTitle>
          <AlertDescription className="flex flex-wrap gap-2">
            {tasks.slice(0, 5).map((todo) => (
              <Button key={todo.id} variant="outline" size="sm" className="max-w-full" onClick={() => openUrgentTask(todo)}
                aria-label={`Open ${todo.title}, due ${todo.date}`}>
                <span className="min-w-0 flex-1 truncate">{todo.title}</span>
                <span className="shrink-0 text-muted-foreground">
                  {todo.date}{todo.endTime || todo.startTime ? ` · ${todo.endTime || todo.startTime}` : ""}
                </span>
              </Button>
            ))}
            {tasks.length > 5 && <span>+{tasks.length - 5} more</span>}
          </AlertDescription>
        </Alert>
      ))}

      <div className="flex flex-col overflow-hidden rounded-md border">
        <div className="flex flex-col gap-4 border-b bg-sidebar p-4 text-sidebar-foreground lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 shrink-0 flex-col gap-1">
            <div className="font-medium text-lg leading-none">{range.title}</div>
            <p className="text-muted-foreground text-sm">
              {(canViewTodos ? (todos ?? []) : []).filter((todo) => isVisibleScheduleTodo(todo.status)).length +
                (canViewMeetings ? (meetings ?? []) : []).filter((meeting) => isVisibleScheduleMeeting(meeting.status)).length}{" "}
              scheduled items
              {!!leaveDates?.length && <span className="ml-2">· {leaveDates.length} approved leave {leaveDates.length === 1 ? "day" : "days"}</span>}
              {(todosLoading || meetingsQuery.isFetching) && <span className="ml-2">· syncing</span>}
            </p>
            <p className="text-xs text-muted-foreground">
              {profile?.role === "manager" && teamScheduleKey
                ? `Viewing ${staffQuery.data?.find((person) => person.key === teamScheduleKey)?.name ?? "staff"}’s tasks and meetings shared with you`
                : "Personal to-dos and meetings shared with you"}
              {profile?.role === "manager" && canViewMeetings ? "; management can view all meetings" : ""} · Africa/Accra
            </p>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {profile?.role === "manager" && (
              <Select
                value={teamScheduleKey || "__mine"}
                onValueChange={(value) => setTeamScheduleKey(value === "__mine" ? "" : value)}
              >
                <SelectTrigger aria-label="Choose schedule to view" className="w-full sm:w-52">
                  <SelectValue placeholder="My schedule" />
                </SelectTrigger>
                <SelectContent align="end">
                  <SelectItem value="__mine">My schedule</SelectItem>
                  {(staffQuery.data ?? []).map((person) => (
                    <SelectItem key={person.key} value={person.key}>
                      {person.name}
                      {person.department ? ` · ${person.department}` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {profile?.role === "manager" && (
              <Button asChild variant="outline">
                <Link href="/dashboard/operations/reminders">
                  <BellRing /> SMS delivery
                </Link>
              </Button>
            )}
            <ButtonGroup>
              <Button size="icon" variant="outline" aria-label="Previous period" onClick={() => controller.prev()}>
                <ChevronLeft />
              </Button>
              <Button variant="outline" onClick={() => controller.today()}>
                Today
              </Button>
              <Button size="icon" variant="outline" aria-label="Next period" onClick={() => controller.next()}>
                <ChevronRight />
              </Button>
            </ButtonGroup>
            <div role="group" aria-label="Calendar view" className="flex flex-wrap gap-1 rounded-lg border bg-background p-1">
              {VIEWS.map(({ key, label }) => {
                const selectedView = (controller.view?.type ?? "timeGridWeek") === key;
                return <Button key={key} size="sm" type="button" variant={selectedView ? "secondary" : "ghost"}
                  aria-pressed={selectedView} onClick={() => { explicitlyPickedView.current = true; controller.changeView(key); }}>
                  {label}
                </Button>;
              })}
            </div>
            {canManageTodos && (
              <Button
                onClick={() => {
                  setQuickAddDate(calendarDateOnly(controller.getDate() ?? now));
                  setShowForm((v) => !v);
                }}
              >
                <Plus />
                Schedule task
              </Button>
            )}
            {canManageMeetings && <Button
              variant="outline"
              onClick={() => {
                setMeetingDefaultDate(today);
                setMeetingDefaultStart(undefined);
                setShowMeetingForm(true);
              }}
            >
              <CalendarDays />
              Meeting
            </Button>}
          </div>
        </div>

        <div className="flex flex-wrap items-end justify-between gap-3 border-b bg-background px-4 py-3">
          <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
            event.preventDefault();
            if (!/^\d{4}-\d{2}-\d{2}$/.test(jumpDate) || Number.isNaN(Date.parse(jumpDate + "T00:00:00Z"))) {
              setJumpError("Choose a valid calendar date.");
              return;
            }
            setJumpError("");
            controller.gotoDate(jumpDate);
          }}>
            <label className="grid gap-1 text-xs font-medium">Go to date
              <Input type="date" value={jumpDate} onChange={(event) => { setJumpDate(event.target.value); setJumpError(""); }} />
            </label>
            <Button type="submit" size="sm" variant="outline">Go</Button>
            {jumpError && <p className="text-xs text-destructive" role="alert">{jumpError}</p>}
          </form>
          <p className="flex max-w-md items-start gap-2 text-xs text-muted-foreground">
            <BellRing className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> Timed tasks use the configured reminders. Open a task to review its device alert.
          </p>
        </div>

        {showForm && canManageTodos && (
          <div className="p-4">
            <QuickAddForm
              defaultDate={quickAddDate}
              onDone={(assignedTo) => {
                if (profile?.role === "manager" && assignedTo)
                  setTeamScheduleKey(assignedTo === profile.key ? "" : assignedTo);
                setShowForm(false);
              }}
            />
          </div>
        )}

        {meetingsQuery.isError && (
          <p role="alert" className="px-4 py-3 text-sm text-destructive">
            Meetings could not be loaded. Your to-dos are still available; refresh the page and try again.
          </p>
        )}
        {todosError && (
          <p role="alert" className="px-4 py-3 text-sm text-destructive">
            Your tasks could not be loaded. Check your connection and refresh to try again.
          </p>
        )}
        {leaveQuery.isError && (
          <Alert variant="destructive" className="m-4 w-auto">
            <AlertTitle>Approved leave could not be loaded</AlertTitle>
            <AlertDescription>
              <p>Tasks and meetings are still available.</p>
              <Button type="button" variant="outline" size="sm" onClick={() => void leaveQuery.refetch()}
                disabled={leaveQuery.isFetching}>Retry approved leave</Button>
            </AlertDescription>
          </Alert>
        )}
        {!showForm &&
          !leaveQuery.isError &&
          !(leaveQuery.isEnabled && leaveQuery.isPending) &&
          !leaveDates?.length &&
          !todosLoading &&
          !todosError &&
          !meetingsQuery.isLoading &&
          !meetingsQuery.isError &&
          (todos ?? []).filter((todo) => isVisibleScheduleTodo(todo.status)).length === 0 &&
          (meetings ?? []).filter((meeting) => isVisibleScheduleMeeting(meeting.status)).length === 0 && (
            <div className="mx-4 my-4 flex flex-col gap-3 rounded-lg border border-dashed bg-muted/30 p-5 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="font-medium">Nothing scheduled for this period</p>
                <p className="text-sm text-muted-foreground">
                  {canManageTodos
                    ? "Add a task with its due date, time, assignee, notes, and client reference. Timed tasks can notify the assignee by SMS."
                    : "Your schedule has no visible items in this period. Use Week or Agenda to check nearby dates."}
                </p>
              </div>
              {canManageTodos && (
                <Button
                  onClick={() => {
                    setQuickAddDate(today);
                    setShowForm(true);
                  }}
                >
                  <Plus />
                  Schedule a task
                </Button>
              )}
            </div>
          )}

        {canManageMeetings && <ScheduleMeetingComposer
          open={showMeetingForm}
          onOpenChange={setShowMeetingForm}
          profile={profile}
          defaultDate={meetingDefaultDate}
          defaultStartTime={meetingDefaultStart}
        />}

        {taskMoveError && (
          <p role="alert" className="border-b px-4 py-2 text-sm text-destructive">{taskMoveError}</p>
        )}

        <EventCalendarViews
          controller={controller}
          initialView="timeGridWeek"
          initialDate={today}
          timeZone="UTC"
          plugins={[dayGridPlugin, timeGridPlugin, listPlugin, interactionPlugin]}
          popoverCloseContent={() => <XIcon className="size-5 text-muted-foreground group-hover:text-foreground" />}
          events={events}
          editable
          selectable={canManageTodos}
          nowIndicator
          eventDrop={handleEventDrop}
          eventResize={handleEventResize}
          eventClick={handleEventClick}
          dateClick={handleDateClick}
          select={handleSelect}
          datesSet={(info) => {
            setRange({
              title: info.view.title,
              from: calendarDateOnly(info.start),
              to: calendarDateOnly(new Date(info.end.getTime() - 1)),
            });
          }}
        />
      </div>

      {activeTask && canViewTodos && (
        <TodoDetailDialog key={activeTask.id} todo={activeTask} canManage={canManageTodos} onClose={() => {
          setSelected(null);
          setSelectedUrgent(null);
          setReminderDialog(null);
        }} />
      )}
      {urgentSelection && !activeTask && (
        <Dialog open onOpenChange={(open) => !open && setSelectedUrgent(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Task details</DialogTitle>
              <DialogDescription>
                {urgentDetails.isError || urgentDetails.isPaused
                  ? "Could not verify this task. No changes are available until it loads."
                  : urgentResult?.state === "changed"
                    ? "This task has changed or closed. Close and check the current schedule."
                    : urgentResult?.state === "unavailable"
                      ? "This task is no longer available in the selected schedule."
                      : "Checking the current task details…"}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              {(urgentDetails.isError || urgentDetails.isPaused) && (
                <Button type="button" disabled={urgentDetails.isFetching} onClick={() => void urgentDetails.refetch()}>Retry task details</Button>
              )}
              <Button type="button" variant="outline" onClick={() => setSelectedUrgent(null)}>Close</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {selectedMeetingId && (verifiedMeeting ? (
        <ScheduleMeetingDetails
          key={verifiedMeeting.id}
          meeting={verifiedMeeting}
          profile={profile}
          canManageAccess={canManageMeetings}
          onClose={() => setSelectedMeeting(null)}
        />
      ) : (
        <Dialog open onOpenChange={(open) => !open && setSelectedMeeting(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Meeting details</DialogTitle>
              <DialogDescription>
                {meetingDetails.isError
                  ? "Could not load this meeting and its attendee details."
                  : meetingDetails.isSuccess
                    ? "This meeting is no longer available to you."
                    : "Loading this meeting and its attendee details…"}
              </DialogDescription>
            </DialogHeader>
            {meetingDetails.isError && (
              <DialogFooter>
                <Button type="button" disabled={meetingDetails.isFetching} onClick={() => void meetingDetails.refetch()}>
                  {meetingDetails.isFetching ? "Retrying…" : "Retry"}
                </Button>
              </DialogFooter>
            )}
          </DialogContent>
        </Dialog>
      ))}
    </div>
  );
}


