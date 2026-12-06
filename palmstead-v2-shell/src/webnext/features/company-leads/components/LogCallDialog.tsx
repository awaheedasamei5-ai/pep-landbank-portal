"use client";

import { Clock3 } from "lucide-react";
import { useId, useRef, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useLogCall } from "../hooks/useCallLog";
import { accraDayKey, formatDurationMinutes, parseStaffReportedCallTiming } from "../../../shared/lib/callTiming";
import { friendlyError } from "../../../shared/lib/friendlyError";
import type { Lead } from "../../../types/domain";

const ACTIONS = ["Call", "WhatsApp message", "Email", "Visit follow-up", "Other contact"];
const METHODS = ["Phone", "WhatsApp", "Email", "In person", "SMS"];
const OUTCOMES = [
  "Reached — interested",
  "Reached — not interested",
  "No answer",
  "Voicemail left",
  "Requested callback",
  "Wrong number",
];

// docs/plans/28-company-leads-engagement-upgrade-plan.md Phase 1 -- the
// real "Log a call" entry point, the one genuinely missing capability:
// activity_log already had method/note/follow columns, but nothing in
// this app ever wrote them or offered a manual form. Native shadcn
// Dialog, same conventions as LeadKycDialog.
export function LogCallDialog({
  lead,
  open,
  onOpenChange,
  onLogged,
}: {
  lead: Lead;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onLogged?: () => void;
}) {
  const logCall = useLogCall();
  const id = useId();
  const saving = useRef<boolean>(false);
  const [action, setAction] = useState(ACTIONS[0]);
  const [method, setMethod] = useState(METHODS[0]);
  const [outcome, setOutcome] = useState<string>("");
  const [note, setNote] = useState("");
  const [follow, setFollow] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [date, setDate] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [endDate, setEndDate] = useState("");
  const [overnight, setOvernight] = useState(false);
  const [timeUnknown, setTimeUnknown] = useState(false);
  const isCall = action === "Call";
  const saveLabel = isCall ? "Log call" : "Log contact";
  const timing =
    isCall && !timeUnknown
      ? parseStaffReportedCallTiming({ date, start, end, endDate: overnight ? endDate : date })
      : undefined;

  function reset() {
    setAction(ACTIONS[0]);
    setMethod(METHODS[0]);
    setOutcome("");
    setNote("");
    setFollow("");
    setError(null);
    setDate("");
    setStart("");
    setEnd("");
    setEndDate("");
    setOvernight(false);
    setTimeUnknown(false);
  }

  async function save() {
    if (saving.current) return;
    if (isCall && !timeUnknown && overnight && !endDate) {
      setError("Enter the date the call ended.");
      return;
    }
    if (timing && !timing.ok) {
      setError(timing.error);
      return;
    }
    saving.current = true;
    setError(null);
    try {
      await logCall.mutateAsync({
        leadId: lead.id,
        client: lead.name,
        action,
        outcome: outcome || null,
        method,
        note: note.trim() || null,
        follow: follow || null,
        callTiming: timing?.ok ? timing.timing : undefined,
      });
      reset();
      onLogged?.();
      onOpenChange(false);
    } catch (e) {
      setError(friendlyError(e, "Could not save this contact"));
    } finally {
      saving.current = false;
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (saving.current) return;
        if (!v) reset();
        onOpenChange(v);
      }}
    >
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="break-words">Log contact · {lead.name}</DialogTitle>
          <DialogDescription>
            Add a call or another contact to this client’s history. Existing entries won’t be changed.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-type`}>Type</Label>
              <Select value={action} onValueChange={setAction}>
                <SelectTrigger id={`${id}-type`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ACTIONS.map((a) => (
                    <SelectItem key={a} value={a}>
                      {a}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-method`}>Method</Label>
              <Select value={method} onValueChange={setMethod}>
                <SelectTrigger id={`${id}-method`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {METHODS.map((m) => (
                    <SelectItem key={m} value={m}>
                      {m}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {isCall && (
            <fieldset className="min-w-0 space-y-3 rounded-xl border bg-muted/25 p-3.5">
              <legend className="px-1">
                <span className="flex items-center gap-1.5 font-semibold text-sm">
                  <Clock3 className="size-4" aria-hidden="true" /> Call timing
                </span>
              </legend>
              <p id={`${id}-timing-description`} className="text-muted-foreground text-xs">
                Enter the times in Ghana time. They’ll be marked staff-reported, not carrier-verified.
              </p>
              <label className="flex min-h-8 items-center gap-2 text-sm" htmlFor={`${id}-unknown`}>
                <input
                  type="checkbox"
                  id={`${id}-unknown`}
                  className="size-4 shrink-0 accent-primary"
                  checked={timeUnknown}
                  onChange={(event) => {
                    setTimeUnknown(event.target.checked);
                    setError(null);
                  }}
                />
                Exact call time is unknown
              </label>
              {!timeUnknown && (
                <>
                  <div className="grid min-w-0 grid-cols-1 gap-2.5 min-[400px]:grid-cols-2">
                    <div className="min-w-0 space-y-1.5 min-[400px]:col-span-2">
                      <Label htmlFor={`${id}-date`}>Call date</Label>
                      <Input
                        className="min-w-0"
                        id={`${id}-date`}
                        type="date"
                        min="2000-01-01"
                        max={accraDayKey(new Date())}
                        value={date}
                        onChange={(event) => setDate(event.target.value)}
                        aria-required="true"
                        aria-describedby={`${id}-timing-description`}
                      />
                    </div>
                    <div className="min-w-0 space-y-1.5">
                      <Label htmlFor={`${id}-start`}>Start time</Label>
                      <Input
                        className="min-w-0"
                        id={`${id}-start`}
                        type="time"
                        value={start}
                        onChange={(event) => setStart(event.target.value)}
                        aria-required="true"
                      />
                    </div>
                    <div className="min-w-0 space-y-1.5">
                      <Label htmlFor={`${id}-end`}>End time</Label>
                      <Input
                        className="min-w-0"
                        id={`${id}-end`}
                        type="time"
                        value={end}
                        onChange={(event) => setEnd(event.target.value)}
                        aria-required="true"
                      />
                    </div>
                  </div>
                  <label className="flex min-h-8 items-center gap-2 text-sm" htmlFor={`${id}-overnight`}>
                    <input
                      type="checkbox"
                      id={`${id}-overnight`}
                      className="size-4 shrink-0 accent-primary"
                      checked={overnight}
                      onChange={(event) => setOvernight(event.target.checked)}
                    />
                    Call ended on a different date
                  </label>
                  {overnight && (
                    <div className="space-y-1.5">
                      <Label htmlFor={`${id}-end-date`}>End date</Label>
                      <Input
                        className="min-w-0"
                        id={`${id}-end-date`}
                        type="date"
                        min={date || "2000-01-01"}
                        max={accraDayKey(new Date())}
                        value={endDate}
                        onChange={(event) => setEndDate(event.target.value)}
                        aria-required="true"
                      />
                    </div>
                  )}
                  <div className="flex flex-wrap items-baseline justify-between gap-2 border-t pt-2 text-xs">
                    <span className="font-medium text-muted-foreground">Call duration</span>
                    <output className="font-semibold tabular-nums" aria-live="polite">
                      {timing?.ok && (!overnight || endDate)
                        ? formatDurationMinutes(timing.timing.durationMinutes)
                        : "—"}
                    </output>
                  </div>
                </>
              )}
            </fieldset>
          )}

          <div className="space-y-1.5">
            <Label htmlFor={`${id}-outcome`}>Outcome</Label>
            <Select value={outcome} onValueChange={setOutcome}>
              <SelectTrigger id={`${id}-outcome`} className="w-full">
                <SelectValue placeholder="What happened?" />
              </SelectTrigger>
              <SelectContent>
                {OUTCOMES.map((o) => (
                  <SelectItem key={o} value={o}>
                    {o}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={`${id}-note`}>Notes</Label>
            <Textarea
              id={`${id}-note`}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="What did they say? Anything to remember for next time."
              rows={3}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={`${id}-follow`}>Next follow-up due (optional)</Label>
            <Input id={`${id}-follow`} type="date" value={follow} onChange={(e) => setFollow(e.target.value)} />
          </div>

          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            disabled={logCall.isPending}
            onClick={() => {
              reset();
              onOpenChange(false);
            }}
          >
            Cancel
          </Button>
          <Button type="button" onClick={save} disabled={logCall.isPending}>
            {logCall.isPending ? "Saving…" : saveLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
