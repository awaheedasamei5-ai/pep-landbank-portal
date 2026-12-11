"use client";

import { useEffect, useState } from "react";

import { useNavigationAccess } from "@/lib/permissions/use-navigation-access";
import { useAuthStore } from "@/stores/auth/auth-store";

import { operationsReminderHref, readOperationsReminderCue, type ReminderView } from "./operations-reminder-cue-model";

export function OperationsReminderCue() {
  const profile = useAuthStore((state) => state.profile);
  const activeKey = profile?.active === true ? profile.key : undefined;
  const isManager = Boolean(activeKey && profile?.role === "manager");
  const access = useNavigationAccess(activeKey, isManager);
  const allowed = isManager || (access.isSuccess &&
    (access.data["operations.todos.view"] === true || access.data["operations.meetings.view"] === true));
  const [cue, setCue] = useState<{ key: string; view: ReminderView; taskReminderRef: string | null } | null>(null);

  useEffect(() => {
    if (!activeKey || !("serviceWorker" in navigator)) return;
    const worker = navigator.serviceWorker;
    function read(event: MessageEvent) {
      const result = readOperationsReminderCue(event, window.location.origin);
      if (!result || !activeKey) return;
      setCue({ key: activeKey, ...result });
      // Acknowledge receipt even if this account cannot see the cue.
      event.ports[0]?.postMessage("palmstead:operations-reminder-received");
    }
    worker.addEventListener("message", read);
    return () => worker.removeEventListener("message", read);
  }, [activeKey]);

  if (!allowed || !cue || cue.key !== activeKey) return null;

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/40 px-4 py-2 text-sm">
      <p role="status">Operations reminder. Your current work is still here.</p>
      <div className="flex flex-wrap items-center gap-3">
        <a href={operationsReminderHref(cue.view, cue.taskReminderRef)} target="_blank" rel="noopener noreferrer"
          className="inline-flex min-h-10 items-center font-medium text-primary underline underline-offset-4">
          {cue.taskReminderRef ? "Open task separately" : "Open Operations separately"}
        </a>
        <button type="button" className="min-h-10 px-2 text-muted-foreground hover:text-foreground"
          onClick={() => setCue(null)}>
          Dismiss
        </button>
      </div>
    </div>
  );
}
