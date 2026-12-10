"use client";

import Link from "next/link";
import { useState } from "react";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, BellRing, RefreshCw } from "lucide-react";

import { PageHeader } from "@/components/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { requireSupabase } from "@/lib/supabase.client";
import { useAuthStore } from "@/stores/auth/auth-store";

import { MyReminderDevices } from "./my-reminder-devices";
import { MyTaskReminderPreference } from "./my-task-reminder-preference";

type ReminderEvent = {
  id: string;
  channel: "sms" | "device";
  item_kind: "task" | "meeting";
  event_kind: "due" | "missed" | "meeting_reminder";
  status: string;
  title: string;
  scheduled_for: string;
  updated_at: string;
  accepted_devices: number;
  provider_accepted_at: string | null;
};

type ReminderActivity = { device_count: number; events: ReminderEvent[] };

function ghanaTime(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "Time unavailable";
  return new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Africa/Accra",
  }).format(date);
}

function eventLabel(event: ReminderEvent) {
  if (event.item_kind === "meeting") return "Meeting starting soon";
  return event.event_kind === "missed" ? "Missed-task follow-up" : "Task reminder";
}

type DeliveryGroup = "pending" | "accepted" | "skipped" | "attention";
type DeliveryState = { label: string; detail: string; group: DeliveryGroup };
const GROUP_LABELS = {
  all: "All statuses", pending: "Queued or sending", accepted: "Accepted by provider",
  skipped: "Cancelled or no device", attention: "Needs attention",
} as const;

function deliveryState(event: ReminderEvent): DeliveryState {
  if (event.channel === "sms" && event.status === "accepted") {
    return {
      label: "SMS provider accepted",
      detail: event.provider_accepted_at
        ? `Accepted ${ghanaTime(event.provider_accepted_at)} (Ghana time). Handset delivery is not confirmed.`
        : "The SMS provider accepted this text. Handset delivery is not confirmed.",
      group: "accepted",
    };
  }
  if (event.channel === "device" && event.status === "sent") {
    const count = event.accepted_devices;
    return {
      label: "Push service accepted",
      detail: count > 0
        ? `The push service accepted this alert for ${count} device${count === 1 ? "" : "s"}. Display and sound are not confirmed.`
        : "The push service marked this alert accepted without a device count. Display and sound are not confirmed.",
      group: "accepted",
    };
  }
  if (event.status === "queued" || event.status === "retry" || event.status === "sending") {
    return {
      label: event.status === "sending" ? "Sending" : event.status === "retry" ? "Retry queued" : "Queued",
      detail: event.status === "sending" ? "A delivery attempt is in progress." :
        event.status === "retry" ? "The reminder is waiting for another delivery attempt." : "The reminder is waiting for its scheduled time.",
      group: "pending",
    };
  }
  if (event.status === "unsubscribed") {
    return {
      label: "No device",
      detail: "No subscribed device was available for this alert. Enable device reminders in My Schedule.",
      group: "skipped",
    };
  }
  if (event.status === "cancelled") {
    return {
      label: "Cancelled",
      detail: "The task, meeting or invitation changed before this reminder was sent.",
      group: "skipped",
    };
  }
  if (event.status === "needs_review") {
    return {
      label: "Under review",
      detail: "The SMS provider result is uncertain. Management can review it before any resend.",
      group: "attention",
    };
  }
  if (event.status === "blocked" || event.status === "failed") {
    return {
      label: event.status === "blocked" ? "Blocked" : "Failed",
      detail: "This reminder was not accepted. Management can check the delivery service and staff contact details.",
      group: "attention",
    };
  }
  return { label: "Status unavailable", detail: "Palmstead cannot confirm the outcome of this reminder.", group: "attention" };
}

export function MyOperationsReminderActivity() {
  const profile = useAuthStore((state) => state.profile);
  const queryClient = useQueryClient();
  const [group, setGroup] = useState<DeliveryGroup | "all">("all");
  const activity = useQuery({
    queryKey: ["myOperationsReminderActivity", profile?.key],
    enabled: Boolean(profile?.active && profile.key),
    refetchInterval: 30_000,
    queryFn: async (): Promise<ReminderActivity> => {
      const { data, error } = await requireSupabase().rpc("get_my_operations_reminder_activity");
      if (error) throw error;
      if (!data || !Array.isArray(data.events) || !Number.isInteger(data.device_count))
        throw new Error("The reminder activity response was incomplete.");
      return data as ReminderActivity;
    },
  });

  const records = activity.data?.events.map((event) => ({ event, state: deliveryState(event) })) ?? [];
  const visible = group === "all" ? records : records.filter(({ state }) => state.group === group);

  if (profile && !profile.active) {
    return (
      <Alert variant="destructive">
        <AlertTitle>Active staff access required</AlertTitle>
        <AlertDescription>Ask Management to check your account before viewing reminder activity.</AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="grid min-w-0 gap-5">
      <div>
        <Button asChild variant="ghost" size="sm" className="mb-2">
          <Link href="/dashboard/operations?view=schedule">
            <ArrowLeft data-icon="inline-start" /> My Schedule
          </Link>
        </Button>
        <PageHeader
          title="My reminder activity"
          description="Your recent Operations task texts and device alerts, shown in Ghana time."
          action={
            <Button
              variant="outline"
              disabled={activity.isFetching}
              onClick={() => {
                void activity.refetch();
                void queryClient.invalidateQueries({ queryKey: ["myOperationsReminderDevices", profile?.key] });
              }}
            >
              <RefreshCw data-icon="inline-start" className={activity.isFetching ? "animate-spin" : undefined} />
              Refresh
            </Button>
          }
        />
      </div>

      <Alert>
        <BellRing />
        <AlertTitle>Delivery status has limits</AlertTitle>
        <AlertDescription>
          A provider accepting a text or push alert does not confirm it appeared on your phone. Device alerts also
          require permission in your browser and operating system.
        </AlertDescription>
      </Alert>

      {activity.isError && (
        <Alert variant="destructive">
          <AlertTitle>Could not load reminder activity</AlertTitle>
          <AlertDescription>
            {activity.data ? "Showing the last successful check. Refresh for current status." :
              "Check your connection, then use Refresh to try again."}
          </AlertDescription>
        </Alert>
      )}

      {activity.isPending && (
        <div className="grid gap-3">
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
        </div>
      )}
      {activity.data && (
        <Card>
          <CardHeader>
            <CardTitle>Recent reminders</CardTitle>
            <CardDescription>
              {activity.data.device_count} opted-in device{activity.data.device_count === 1 ? "" : "s"} on your account
              · showing {visible.length} of {records.length} recent records
              {activity.isError && " · Not current"}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {records.length > 0 && (
              <label className="mb-2 flex flex-wrap items-center gap-2 text-sm font-medium">
                Delivery status
                <select
                  className="rounded-md border bg-background px-3 py-2 text-sm"
                  value={group}
                  onChange={(event) => setGroup(event.target.value as keyof typeof GROUP_LABELS)}
                >
                  {Object.entries(GROUP_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select>
              </label>
            )}
            {records.length === 0 ? (
              <div className="grid justify-items-center gap-2 rounded-lg border border-dashed p-6 text-center">
                <BellRing className="text-muted-foreground" />
                <p className="font-medium">No reminder records yet</p>
                <p className="max-w-md text-muted-foreground text-sm">
                  Recorded task and meeting alerts will appear here. This list is not a complete record of all SMS messages.
                </p>
                <Button asChild variant="outline" size="sm" className="mt-2">
                  <Link href="/dashboard/operations?view=schedule">Open My Schedule</Link>
                </Button>
              </div>
            ) : visible.length === 0 ? (
              <p className="py-4 text-sm text-muted-foreground">No recent reminders match this filter.</p>
            ) : (
              <ul className="divide-y">
                {visible.map(({ event, state }) => {
                  return (
                    <li
                      key={`${event.channel}-${event.id}`}
                      className="flex min-w-0 flex-col gap-2 py-4 sm:flex-row sm:items-start sm:justify-between"
                    >
                      <div className="min-w-0">
                        <p className="break-words font-medium">{event.title}</p>
                        <p className="text-muted-foreground text-sm">
                          {eventLabel(event)} · {event.channel === "sms" ? "SMS" : "Device alert"} · Scheduled{" "}
                          {ghanaTime(event.scheduled_for)}
                        </p>
                        <p className="mt-1 text-muted-foreground text-xs">{state.detail}</p>
                      </div>
                      <Badge
                        variant={state.group === "attention" ? "destructive" : "secondary"}
                        className="self-start whitespace-normal text-left sm:shrink-0"
                      >
                        {state.label}
                      </Badge>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      )}
      <MyTaskReminderPreference />
      <MyReminderDevices />
    </div>
  );
}
